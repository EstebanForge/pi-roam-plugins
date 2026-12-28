// Helpers shared by the text-only and the bridged stream: flatten a transcript into one text prompt, usage, stop reasons.

import {
	type AssistantMessage,
	type StopReason,
	type TranscriptContext,
	getCurrentSystemPrompt,
} from "@earendil-works/pi-roam/v1/worker";
import type { AcpConfigOption } from "./client.ts";

export function emptyUsage(): AssistantMessage["usage"] {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

export function formatMessageContent(content: unknown): string {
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

export function buildPromptText(context: TranscriptContext): string {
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

/**
 * The text of the last user message in `context`: what a new turn sends to a session that already has the history.
 * Consecutive trailing user messages (a prompt plus an injected block such as agentmemory's recall) go together.
 */
export function lastUserText(context: TranscriptContext): string | undefined {
	const parts: string[] = [];
	let index = context.messages.length - 1;
	while (index >= 0) {
		const msg = context.messages[index];
		if (msg?.role !== "user") break;
		const text = formatMessageContent(msg.content);
		if (text) parts.unshift(text);
		index--;
	}
	if (parts.length > 0) return parts.join("\n\n");
	for (let i = context.messages.length - 1; i >= 0; i--) {
		const msg = context.messages[i];
		if (msg?.role === "user") {
			const text = formatMessageContent(msg.content);
			if (text) return text;
		}
	}
	return undefined;
}

export function mapStopReason(
	reason: string,
	providerName = "The provider",
): { stopReason: "stop" | "length" | "aborted" | "error"; errorMessage?: string } {
	switch (reason) {
		case "end_turn":
		case "stop_sequence":
			return { stopReason: "stop" };
		case "max_tokens":
			return { stopReason: "length" };
		case "cancelled":
			return { stopReason: "aborted" };
		case "refusal":
			return { stopReason: "error", errorMessage: `${providerName} refused to complete the request.` };
		default:
			return { stopReason: "error", errorMessage: `Unhandled ${providerName} stop reason: ${reason}` };
	}
}

/**
 * Applies the model and effort select options to an open session. The adapter's options are re-read after the model
 * change: a model without effort (Haiku) drops the `effort` option, and setting it then fails with an internal error.
 */
export async function applySessionOptions(
	client: {
		setConfigOption(sessionId: string, configId: string, value: string): Promise<AcpConfigOption[] | undefined>;
	},
	sessionId: string,
	configOptions: AcpConfigOption[],
	modelValue: string,
	effort: { readonly id: string; readonly value: string } | undefined,
): Promise<void> {
	let current = configOptions;
	if (supportsConfigOption(current, "model", modelValue)) {
		const updated = await client.setConfigOption(sessionId, "model", modelValue);
		// An empty list means the adapter gave no option details: keep what we knew.
		if (updated !== undefined && updated.length > 0) current = updated;
	}
	if (effort !== undefined && supportsConfigOption(current, effort.id, effort.value)) {
		await client.setConfigOption(sessionId, effort.id, effort.value);
	}
}

export function supportsConfigOption(configOptions: AcpConfigOption[], id: string, value: string): boolean {
	if (configOptions.length === 0) return true;
	const opt = configOptions.find((entry) => entry.id === id);
	if (!opt) return false;
	if (!opt.options || opt.options.length === 0) return true;
	return opt.options.some((entry) => entry.value === value);
}
