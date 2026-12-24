import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Model,
	type SimpleStreamOptions,
	type TranscriptContext,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentTools,
} from "@earendil-works/pi-roam/v1/worker";
import { streamClaudeBridged } from "./bridged-stream.ts";
import { resolveAdapter } from "./adapter.ts";
import { AcpClient, type AcpMcpServer } from "./client.ts";
import { type DiscoveredClaudeModel, toClaudeEffort } from "./models.ts";
import { buildPromptText, emptyUsage, mapStopReason, supportsConfigOption } from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

export interface StreamClaudeOptions extends SimpleStreamOptions {
	discovered?: DiscoveredClaudeModel;
	env?: Record<string, string>;
	cwd?: string;
	/** Hook left open for future MCP bridge parity (v0.2+). */
	mcpServers?: () => AcpMcpServer[];
}

/**
 * The Claude provider's stream: with tools declared, the agent runs through the MCP tool bridge (bridged-stream.ts);
 * without tools (plain chat, compaction), the text-only path flattens the transcript into one prompt.
 */
export function streamClaude(
	model: Model<Api>,
	context: TranscriptContext,
	options?: StreamClaudeOptions,
): AssistantMessageEventStream {
	const tools = getCurrentTools(context.messages);
	if (options?.sessionId !== undefined && tools.length > 0) {
		return streamClaudeBridged(model, context, options);
	}
	return streamClaudeText(model, context, options);
}

export function streamClaudeText(
	model: Model<Api>,
	context: TranscriptContext,
	options?: StreamClaudeOptions,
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

		let client: AcpClient | undefined;
		let sessionId: string | undefined;
		let tempCwd: string | undefined;
		let started = false;
		let activeKind: "thinking" | "text" | undefined;
		let activeIndex: number | undefined;
		let textBuf = "";
		let thoughtBuf = "";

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
				thoughtBuf += delta;
				block.thinking += delta;
				stream.push({ type: "thinking_delta", contentIndex: activeIndex!, delta, partial: output });
			} else if (kind === "text" && block?.type === "text") {
				textBuf += delta;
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

		const onAbort = () => {
			if (!client) return;
			if (sessionId) client.cancel(sessionId);
			else void client.close();
		};
		options?.signal?.addEventListener("abort", onAbort, { once: true });

		try {
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const env = options?.env ?? {};
			const adapter = resolveAdapter(env);
			const promptText = buildPromptText(context);
			const cwd = options?.cwd ?? (tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "claude-acp-")));

			client = new AcpClient({
				binary: adapter.command,
				args: adapter.args,
				cwd,
				env,
				mcpServers: options?.mcpServers,
				onUpdate: (_sid, update) => {
					if (!update) return;
					if (update.kind === "thought") appendDelta("thinking", update.delta);
					else if (update.kind === "text") appendDelta("text", update.delta);
				},
			});

			await client.initialize();
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const session = await client.newSession(cwd);
			sessionId = session.sessionId;
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const modelValue = options?.discovered?.configValue ?? model.id;
			if (supportsConfigOption(session.configOptions, "model", modelValue)) {
				await client.setConfigOption(sessionId, "model", modelValue);
			}
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const effort = toClaudeEffort(options?.reasoning, options?.discovered?.efforts ?? [], options?.discovered?.defaultEffort);
			if (effort && supportsConfigOption(session.configOptions, "effort", effort)) {
				await client.setConfigOption(sessionId, "effort", effort);
			}
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const result = await client.prompt(sessionId, [{ type: "text", text: promptText }]);
			ensureStart();
			closeActiveBlock();

			if (result.usage) {
				output.usage.input = result.usage.inputTokens ?? 0;
				output.usage.output = result.usage.outputTokens ?? 0;
				output.usage.cacheRead = result.usage.cacheReadTokens ?? 0;
				output.usage.cacheWrite = result.usage.cacheWriteTokens ?? 0;
				if (result.usage.reasoningTokens !== undefined) output.usage.reasoning = result.usage.reasoningTokens;
				output.usage.totalTokens =
					result.usage.totalTokens ??
					output.usage.input + output.usage.output + output.usage.cacheRead + output.usage.cacheWrite;
			} else {
				const est = synthesizeUsage(promptText, textBuf, thoughtBuf);
				output.usage.input = est.inputTokens;
				output.usage.output = est.outputTokens;
				output.usage.reasoning = est.reasoningTokens;
				output.usage.totalTokens = est.totalTokens;
			}
			calculateCost(model, output.usage);

			const mapped = mapStopReason(result.stopReason);
			output.stopReason = mapped.stopReason;
			if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
			if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
				stream.push({ type: "error", reason: mapped.stopReason, error: output });
			} else {
				stream.push({ type: "done", reason: mapped.stopReason, message: output });
			}
			stream.end(output);
		} catch (err) {
			closeActiveBlock();
			const message = err instanceof Error ? err.message : String(err);
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = redactText(message);
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end(output);
		} finally {
			options?.signal?.removeEventListener("abort", onAbort);
			if (client) {
				if (sessionId && !options?.signal?.aborted) await client.closeSession(sessionId);
				await client.close();
			}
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
