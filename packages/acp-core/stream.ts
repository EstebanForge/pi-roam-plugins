// The provider factory: one deep interface over the ACP protocol. With tools declared and a session id, the agent runs
// through the loopback MCP bridge (bridged-stream.ts); without tools (plain chat, compaction), the text-only path
// flattens the transcript into one prompt. The text path keeps the bridged path's provider policies (transient startup
// retry, empty-answer nudge) so one-shot memory and compaction calls are not weaker than a chat turn, and folds an
// oversized compaction prompt instead of clipping it (compaction-fold.ts).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentTools,
	type Model,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type AcpAdapter, type AcpProvider, type AcpStreamOptions, quotaMessage } from "./adapter.ts";
import { streamAcpBridged } from "./bridged-stream.ts";
import { AcpClient, type AcpImageBlock, type AcpPromptBlock } from "./client.ts";
import { clipToBytes, flattenedPrompt, foldStep, parseCompactionPrompt, planCompactionFold } from "./compaction-fold.ts";
import { applyModelOptions } from "./options.ts";
import {
	buildPromptTextDetailed,
	currentInputImages,
	currentInputText,
	currentSystemPromptText,
	emptyUsage,
	mapStopReason,
	PROMPT_BUDGET_BYTES,
} from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

/** Builds a provider over `adapter`: its streams and nothing else. */
export function createAcpProvider<D = unknown>(adapter: AcpAdapter<D>): AcpProvider<D> {
	return {
		stream(model, context, options) {
			const tools = getCurrentTools(context.messages);
			if (options?.sessionId !== undefined && tools.length > 0) {
				return streamAcpBridged(adapter, model, context, options);
			}
			return streamAcpText(adapter, model, context, options);
		},
	};
}

/** Waits `ms`, ending early when `signal` aborts. */
function abortablePause(ms: number, signal: AbortSignal | undefined): Promise<void> {
	if (signal?.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** One prompt run's answer. Usage is accumulated in the stream's own total as each attempt lands. */
interface PromptOutcome {
	stopReason: "stop" | "length" | "aborted" | "error";
	errorMessage?: string;
	text: string;
	/** The agent's reported context size, when it sent a `usage_update`. */
	contextUsed?: number;
}

/** Whether a provider error text looks transient (the same class pi-durable retries a compaction for). */
const RETRYABLE_ERROR_PATTERN =
	/\b(429|500|502|503|504|529)\b|overloaded|server_busy|rate.?limit|too many requests|timed out|timeout|econnreset|etimedout|fetch failed|socket hang up|currently experiencing high demand/i;

function isRetryableError(message: string | undefined): boolean {
	return message !== undefined && RETRYABLE_ERROR_PATTERN.test(message);
}

function addUsage(total: AssistantMessage["usage"], part: AssistantMessage["usage"]): void {
	total.input += part.input;
	total.output += part.output;
	total.cacheRead += part.cacheRead;
	total.cacheWrite += part.cacheWrite;
	total.totalTokens += part.totalTokens;
	if (part.reasoning !== undefined) total.reasoning = (total.reasoning ?? 0) + part.reasoning;
}

export function streamAcpText<D>(
	adapter: AcpAdapter<D>,
	model: Model<Api>,
	context: TranscriptContext,
	options?: AcpStreamOptions<D>,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();

	void (async () => {
		const output: AssistantMessage = {
			role: "assistant",
			content: [],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: emptyUsage(),
			stopReason: "stop",
			timestamp: Date.now(),
		};

		let started = false;
		let activeKind: "thinking" | "text" | undefined;
		let activeIndex: number | undefined;
		/** Whether the prompt under way streams its deltas into `output` (only the final fold step does). */
		let emit = true;
		let textBuf = "";
		let thoughtBuf = "";
		/** Tokens the agent reported as its current context (`usage_update.used`); what compaction measures. */
		let contextUsed: number | undefined;

		let client: AcpClient | undefined;
		let sessionId: string | undefined;
		let tempCwd: string | undefined;
		let spec: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv } | undefined;
		let cwd: string | undefined;
		/** Every attempt's usage, across all steps; assigned to `output.usage` even when a step throws. */
		const merged = emptyUsage();
		let lastContextUsed: number | undefined;

		const ensureStart = () => {
			if (started) return;
			started = true;
			stream.push({ type: "start", partial: output });
		};

		const closeActiveBlock = () => {
			if (activeIndex === undefined || !activeKind) return;
			const block = output.content[activeIndex];
			if (activeKind === "thinking" && block?.type === "thinking") {
				stream.push({
					type: "thinking_end",
					contentIndex: activeIndex,
					content: block.thinking,
					partial: output,
				});
			} else if (activeKind === "text" && block?.type === "text") {
				stream.push({
					type: "text_end",
					contentIndex: activeIndex,
					content: block.text,
					partial: output,
				});
			}
			activeIndex = undefined;
			activeKind = undefined;
		};

		const appendDelta = (kind: "thinking" | "text", delta: string) => {
			if (!delta) return;
			if (kind === "thinking") thoughtBuf += delta;
			else textBuf += delta;
			if (!emit) return;
			ensureStart();
			if (activeKind !== kind) {
				closeActiveBlock();
				activeKind = kind;
				activeIndex = output.content.length;
				if (kind === "thinking") {
					output.content.push({ type: "thinking", thinking: "" });
					stream.push({ type: "thinking_start", contentIndex: activeIndex, partial: output });
				} else {
					output.content.push({ type: "text", text: "" });
					stream.push({ type: "text_start", contentIndex: activeIndex, partial: output });
				}
			}
			const block = activeIndex !== undefined ? output.content[activeIndex] : undefined;
			if (kind === "thinking" && block?.type === "thinking") {
				block.thinking += delta;
				stream.push({ type: "thinking_delta", contentIndex: activeIndex!, delta, partial: output });
			} else if (kind === "text" && block?.type === "text") {
				block.text += delta;
				stream.push({ type: "text_delta", contentIndex: activeIndex!, delta, partial: output });
			}
		};

		const finishAborted = () => {
			closeActiveBlock();
			output.stopReason = "aborted";
			stream.push({ type: "error", reason: "aborted", error: output });
			stream.end(output);
		};

		const finishError = (message: string) => {
			closeActiveBlock();
			output.stopReason = "error";
			output.errorMessage = message;
			stream.push({ type: "error", reason: "error", error: output });
			stream.end(output);
		};

		const onAbort = () => {
			if (!client) return;
			if (sessionId) client.cancel(sessionId);
			else void client.close();
		};
		options?.signal?.addEventListener("abort", onAbort, { once: true });

		// Text is held briefly when the provider has a transient startup error (agy's model catalog not loaded yet), so it
		// can be dropped and retried on a fresh session instead of reaching Pi Roam as an answer.
		const transientPolicy = adapter.transient;
		let pendingText = "";
		let transient = false;
		const noteTransient = (text: string) => {
			if (transientPolicy === undefined || transient || !transientPolicy.detect(text)) return;
			transient = true;
		};
		const flushText = () => {
			if (pendingText === "") return;
			const text = pendingText;
			pendingText = "";
			noteTransient(text);
			if (!transient) appendDelta("text", text);
		};

		const closeClient = async () => {
			const current = client;
			const sid = sessionId;
			client = undefined;
			sessionId = undefined;
			if (current === undefined) return;
			if (sid !== undefined && !options?.signal?.aborted) await current.closeSession(sid).catch(() => {});
			await current.close().catch(() => {});
		};

		/** Spawns the CLI and opens a fresh session for one prompt (a transient retry replaces it). */
		const open = async () => {
			const opened = new AcpClient({
				spawn: spec!,
				cwd: cwd as string,
				clientInfo: adapter.clientInfo,
				mcpServers: options?.mcpServers,
				onUpdate: (_sid, update) => {
					// A chunk from a replaced or closed client must never reach this stream.
					if (client !== opened) return;
					if (!update) return;
					if (update.kind === "thought") appendDelta("thinking", update.delta);
					else if (update.kind === "text") {
						if (transientPolicy === undefined) {
							appendDelta("text", update.delta);
						} else {
							pendingText += update.delta;
							noteTransient(pendingText);
							if (!transient && pendingText.length >= 120) flushText();
						}
					} else if (update.kind === "usage") contextUsed = update.used;
				},
			});
			client = opened;
			await opened.initialize();
			if (options?.signal?.aborted) return;
			const session = await opened.newSession(cwd as string, adapter.newSessionMeta?.());
			sessionId = session.sessionId;
			if (options?.signal?.aborted) return;
			await applyModelOptions(adapter, opened, sessionId, session.configOptions, model, options ?? {});
		};

		/**
		 * Runs one prompt on its own fresh session: transient startup errors retry on a new session, an empty answer is
		 * nudged on the same session. Streams deltas only when `streamOutput` is true. Each non-transient attempt's usage
		 * lands in `merged` as it completes, so a later failure keeps what was already paid for. The session of a
		 * streaming step is closed by the stream's own teardown (after `done`), a silent step's right here.
		 */
		const runPrompt = async (
			promptText: string,
			streamOutput: boolean,
			images: readonly AcpImageBlock[] = [],
		): Promise<PromptOutcome> => {
			emit = streamOutput;
			let transientRetries = 0;
			let emptyRetries = 0;
			let pendingPrompt: string | undefined;
			try {
				await open();
				if (options?.signal?.aborted) return { stopReason: "aborted", text: "" };
				for (;;) {
					if (options?.signal?.aborted) return { stopReason: "aborted", text: "" };
					const text = pendingPrompt ?? promptText;
					// A nudge continues the same session, which already has the images; a fresh prompt carries them.
					const blocks: AcpPromptBlock[] = [
						{ type: "text", text },
						...(pendingPrompt === undefined ? images : []),
					];
					pendingPrompt = undefined;
					textBuf = "";
					thoughtBuf = "";
					contextUsed = undefined;
					transient = false;
					pendingText = "";

					const result = await client!.prompt(sessionId!, blocks);
					if (emit) ensureStart();
					flushText();
					closeActiveBlock();

					const attempt = emptyUsage();
					if (result.usage) {
						attempt.input = result.usage.inputTokens ?? 0;
						attempt.output = result.usage.outputTokens ?? 0;
						attempt.cacheRead = result.usage.cacheReadTokens ?? 0;
						attempt.cacheWrite = result.usage.cacheWriteTokens ?? 0;
						if (result.usage.reasoningTokens !== undefined) attempt.reasoning = result.usage.reasoningTokens;
						attempt.totalTokens =
							result.usage.totalTokens ??
							attempt.input + attempt.output + attempt.cacheRead + attempt.cacheWrite;
					} else {
						const est = synthesizeUsage(text, textBuf, thoughtBuf);
						attempt.input = est.inputTokens;
						attempt.output = est.outputTokens;
						attempt.reasoning = est.reasoningTokens;
						attempt.totalTokens = est.totalTokens;
					}
					// The agent's own context size is the number compaction measures; the adapter's usage is what was billed.
					if (contextUsed !== undefined) attempt.totalTokens = contextUsed;

					if (transient) {
						const policy = transientPolicy as NonNullable<typeof transientPolicy>;
						if (transientRetries >= policy.maxRetries) {
							return { stopReason: "error", errorMessage: policy.errorText, text: "" };
						}
						transientRetries++;
						await closeClient();
						await abortablePause(policy.pauseMs, options?.signal);
						if (options?.signal?.aborted) return { stopReason: "aborted", text: "" };
						// Drop what the failed startup attempt streamed (thoughts included): the retry starts clean.
						if (emit) {
							output.content.length = 0;
							activeKind = undefined;
							activeIndex = undefined;
						}
						textBuf = "";
						thoughtBuf = "";
						pendingText = "";
						transient = false;
						contextUsed = undefined;
						await open();
						if (options?.signal?.aborted) return { stopReason: "aborted", text: "" };
						continue;
					}

					addUsage(merged, attempt);

					const mapped = mapStopReason(result.stopReason, adapter.name);
					// A prompt that ended with only thoughts (or a refused native tool, for adapters whose text path still offers
					// one) is continued on the same session with a corrective prompt before it is reported as a failure.
					if (mapped.stopReason === "stop" && textBuf.trim() === "") {
						const policy = adapter.emptyAnswer;
						if (emptyRetries < policy.maxRetries) {
							emptyRetries++;
							pendingPrompt = policy.nudge(false);
							continue;
						}
						return { stopReason: "error", errorMessage: policy.errorText, text: "" };
					}

					return {
						stopReason: mapped.stopReason,
						...(mapped.errorMessage === undefined ? {} : { errorMessage: mapped.errorMessage }),
						text: textBuf,
						...(contextUsed === undefined ? {} : { contextUsed }),
					};
				}
			} finally {
				if (!streamOutput) await closeClient();
			}
		};

		try {
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const env: Record<string, string> = options?.env ?? (process.env as Record<string, string>);
			spec = adapter.spawn(env);
			let workCwd = options?.cwd;
			if (workCwd === undefined) {
				tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "acp-"));
				workCwd = tempCwd;
			}
			cwd = workCwd;

			const system = currentSystemPromptText(context);
			// A compaction request is a transcript of its own: one user message (pi-durable's summary prompt) and nothing
			// else but system messages. A chat message that merely starts with the marker keeps its own history.
			const nonSystem = context.messages.filter((message) => message.role !== "system");
			const plainCompaction = nonSystem.length === 1 && nonSystem[0]?.role === "user";
			const compaction = plainCompaction ? parseCompactionPrompt(currentInputText(context) ?? "") : undefined;
			const defaultBudget = adapter.promptBudgetBytes ?? PROMPT_BUDGET_BYTES;
			const budget =
				compaction === undefined ? defaultBudget : (adapter.compactionPromptBudget?.(model) ?? defaultBudget);
			const plan =
				compaction === undefined
					? undefined
					: planCompactionFold({
							system,
							body: compaction.body,
							tail: compaction.tail,
							budgetBytes: budget,
						});

			let outcome: PromptOutcome | undefined;

			if (plan === undefined || compaction === undefined) {
				// A compaction prompt that fits is sent as the exact flattened text the planner measured (the general
				// builder reserves bytes for omission markers and could clip it at the very top of the budget).
				const promptText =
					compaction !== undefined
						? flattenedPrompt(system, currentInputText(context) ?? "")
						: buildPromptTextDetailed(context, { budgetBytes: budget }).text;
				// A compaction prompt is a text-only summary request; a chat turn carries the current input's images.
				const images = compaction === undefined ? currentInputImages(context) : [];
				outcome = await runPrompt(promptText, true, images);
				lastContextUsed = outcome.contextUsed;
			} else {
				// A compaction prompt larger than the budget: summarize the conversation in ordered parts, each step
				// carrying the earlier summary forward (the summarization prompt asks the model to fold it in). Only the
				// last step streams, so the summary the caller keeps is the last step's answer. A step that does not stop
				// cleanly ends the fold: a truncated middle summary must never become the final one.
				let previousSummary: string | undefined;
				for (let index = 0; index < plan.parts.length; index++) {
					if (options?.signal?.aborted) {
						outcome = { stopReason: "aborted", text: "" };
						break;
					}
					const isLast = index === plan.parts.length - 1;
					const step = foldStep(system, plan, plan.parts, compaction.tail, index, previousSummary);
					let result = await runPrompt(step.prompt, isLast);
					// One in-place retry of the same step for a transient provider failure, before pi-durable's own
					// retry restarts the whole fold from step 1.
					if (result.stopReason === "error" && isRetryableError(result.errorMessage) && !options?.signal?.aborted) {
						result = await runPrompt(step.prompt, isLast);
					}
					if (result.contextUsed !== undefined) lastContextUsed = result.contextUsed;
					outcome = result;
					if (result.stopReason !== "stop") break;
					if (!isLast) previousSummary = clipToBytes(result.text.trim(), plan.summaryReserveBytes);
				}
			}

			if (lastContextUsed !== undefined) merged.totalTokens = lastContextUsed;
			output.usage = merged;
			calculateCost(model, output.usage);

			if (outcome === undefined) {
				finishError("The provider returned no answer.");
				return;
			}
			if (outcome.stopReason === "aborted") {
				finishAborted();
				return;
			}
			output.stopReason = outcome.stopReason;
			if (outcome.errorMessage !== undefined) output.errorMessage = outcome.errorMessage;
			ensureStart();
			if (outcome.stopReason === "error") {
				stream.push({ type: "error", reason: "error", error: output });
			} else {
				stream.push({ type: "done", reason: outcome.stopReason, message: output });
			}
			stream.end(output);
		} catch (err) {
			closeActiveBlock();
			const message = quotaMessage(adapter, err) ?? (err instanceof Error ? err.message : String(err));
			// Usage already paid for (earlier steps, earlier attempts) is kept on the error message.
			output.usage = merged;
			calculateCost(model, output.usage);
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = redactText(message);
			ensureStart();
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end(output);
		} finally {
			options?.signal?.removeEventListener("abort", onAbort);
			await closeClient();
			if (tempCwd) {
				try {
					fs.rmSync(tempCwd, { recursive: true, force: true });
				} catch {
					// Best-effort temp directory cleanup.
				}
			}
		}
	})();

	return stream;
}
