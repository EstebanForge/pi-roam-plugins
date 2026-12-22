import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentSystemPrompt,
	type Model,
	type SimpleStreamOptions,
	type StopReason,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { resolveAgyBinaryWithReason } from "./cli.ts";
import { AcpClient, type AcpConfigOption, type AcpMcpServer } from "./client.ts";
import { type DiscoveredAgyModel, toAgyEffort } from "./models.ts";
import { redactText } from "./redact.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

export interface StreamAntigravityOptions extends SimpleStreamOptions {
	discovered?: DiscoveredAgyModel;
	env?: Record<string, string>;
	cwd?: string;
	/** Hook left open for future MCP bridge parity (v0.2+). */
	mcpServers?: () => AcpMcpServer[];
}

function emptyUsage(): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function formatMessageContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		const b = block as { type?: unknown; text?: unknown; name?: unknown; arguments?: unknown };
		if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
		else if (b.type === "toolCall" && typeof b.name === "string") {
			parts.push(`[tool call: ${b.name}(${JSON.stringify(b.arguments ?? {})})]`);
		}
	}
	return parts.join("\n");
}

function buildPromptText(context: TranscriptContext): string {
	const sections: string[] = [];
	const systemPrompt = getCurrentSystemPrompt(context.messages);
	if (systemPrompt) sections.push(`System:\n${systemPrompt}`);
	for (const msg of context.messages) {
		if (msg.role === "user") {
			const text = formatMessageContent(msg.content);
			if (text) sections.push(`User:\n${text}`);
		} else if (msg.role === "assistant") {
			const text = formatMessageContent(msg.content);
			if (text) sections.push(`Assistant:\n${text}`);
		} else if (msg.role === "toolResult") {
			const text = formatMessageContent(msg.content);
			sections.push(`Tool Result (${msg.toolName}):\n${text}`);
		}
	}
	return sections.join("\n\n");
}

function mapStopReason(reason: string): { stopReason: StopReason; errorMessage?: string } {
	switch (reason) {
		case "end_turn":
		case "stop_sequence":
			return { stopReason: "stop" };
		case "max_tokens":
			return { stopReason: "length" };
		case "cancelled":
			return { stopReason: "aborted" };
		case "refusal":
			return { stopReason: "error", errorMessage: "Antigravity refused to complete the request." };
		default:
			return { stopReason: "error", errorMessage: `Unhandled Antigravity stop reason: ${reason}` };
	}
}

function supportsConfigOption(configOptions: AcpConfigOption[], id: string, value: string): boolean {
	if (configOptions.length === 0) return true;
	const opt = configOptions.find((entry) => entry.id === id);
	if (!opt) return false;
	if (!opt.options || opt.options.length === 0) return true;
	return opt.options.some((entry) => entry.value === value);
}

export function streamAntigravity(
	model: Model<Api>,
	context: TranscriptContext,
	options?: StreamAntigravityOptions,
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
			const resolved = resolveAgyBinaryWithReason(env);
			if (!resolved.command) {
				output.stopReason = "error";
				output.errorMessage = resolved.error ?? "Antigravity CLI (agy) was not found on PATH.";
				stream.push({ type: "error", reason: "error", error: output });
				stream.end(output);
				return;
			}

			const promptText = buildPromptText(context);
			const cwd = options?.cwd ?? (tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "agy-roam-")));

			client = new AcpClient({
				binary: resolved.command,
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

			if (supportsConfigOption(session.configOptions, "model", model.id)) {
				await client.setConfigOption(sessionId, "model", model.id);
			}
			if (options?.signal?.aborted) {
				finishAborted();
				return;
			}

			const effort = toAgyEffort(options?.reasoning, options?.discovered?.efforts ?? [], options?.discovered?.defaultEffort);
			if (effort && supportsConfigOption(session.configOptions, "thought_level", effort)) {
				await client.setConfigOption(sessionId, "thought_level", effort);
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
