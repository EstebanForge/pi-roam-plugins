// Helpers shared by the text-only and the bridged stream: flatten a transcript into one text prompt, usage, stop reasons.

import {
	type AssistantMessage,
	getCurrentSystemPrompt,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import type { AcpConfigOption, AcpImageBlock } from "./client.ts";

/** What an image block reads as in the flattened text: the image itself travels beside the prompt as an ACP block. */
export const IMAGE_PLACEHOLDER = "[image]";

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
		else if (b.type === "image") parts.push(IMAGE_PLACEHOLDER);
		else if (b.type === "toolCall" && typeof b.name === "string") {
			parts.push(`[tool call: ${b.name}(${JSON.stringify(b.arguments ?? {})})]`);
		}
	}
	return parts.join("\n");
}

/** UTF-8 byte cap for the flattened transcript sent to a fresh ACP session.
 *  agy cuts prompts above 192,000 bytes from the tail with no error (observed
 *  live: a 544k-byte prompt was cut at 192,000 bytes, losing the user's current
 *  message and the tools note), so the default leaves margin. Adapters with
 *  larger provider limits set `promptBudgetBytes`. */
export const PROMPT_BUDGET_BYTES = 160_000;
/** Per-message byte cap for historical assistant and user messages. */
export const HISTORY_MESSAGE_CAP_BYTES = 20_000;
/** Per-message byte cap for historical tool results (command output and diffs are the bulk of a transcript). */
export const TOOL_RESULT_CAP_BYTES = 8_000;
/** Per-message byte cap for the current run's tool results (a fresh session reopening mid tool loop). */
export const CURRENT_TOOL_RESULT_CAP_BYTES = 40_000;
const SECTION_SEPARATOR = "\n\n";
const SECTION_SEPARATOR_BYTES = 2;
const CLIP_MARKER = "\n[truncated]";
const HISTORY_OMITTED_MARKER = "[Earlier conversation omitted to fit the provider's prompt limit.]";
const TOOL_RESULTS_OMITTED_MARKER = "[Earlier tool results omitted to fit the provider's prompt limit.]";
/** Share of the budget the system prompt may take before it is clipped. */
const SYSTEM_BUDGET_SHARE = 0.6;

export function byteLength(text: string): number {
	return Buffer.byteLength(text, "utf8");
}

/** Longest prefix of `text` within `maxBytes` UTF-8 bytes, never splitting a surrogate pair. */
export function prefixByBytes(text: string, maxBytes: number): string {
	if (maxBytes <= 0) return "";
	if (byteLength(text) <= maxBytes) return text;
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (byteLength(text.slice(0, mid)) <= maxBytes) low = mid;
		else high = mid - 1;
	}
	if (low > 0 && /[\uD800-\uDBFF]/.test(text[low - 1] ?? "")) low--;
	return text.slice(0, low);
}

/** Shortest suffix of `text` within `maxBytes` UTF-8 bytes, never starting on a low surrogate. */
function suffixByBytes(text: string, maxBytes: number): string {
	if (maxBytes <= 0) return "";
	if (byteLength(text) <= maxBytes) return text;
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.floor((low + high) / 2);
		if (byteLength(text.slice(mid)) <= maxBytes) high = mid;
		else low = mid + 1;
	}
	if (low < text.length && /[\uDC00-\uDFFF]/.test(text[low] ?? "")) low++;
	return text.slice(low);
}

/** Keeps the head and tail of an oversized text, marking the cut. */
function clipToBytes(text: string, capBytes: number): string {
	if (byteLength(text) <= capBytes) return text;
	const markerBytes = byteLength(CLIP_MARKER) + 1;
	const room = Math.max(0, capBytes - markerBytes);
	if (room <= 0) return prefixByBytes(CLIP_MARKER, capBytes);
	const headBytes = Math.ceil(room * 0.75);
	const tailBytes = room - headBytes;
	const head = prefixByBytes(text, headBytes);
	const tail = tailBytes > 0 ? suffixByBytes(text, tailBytes) : "";
	return tail ? `${head}${CLIP_MARKER}\n${tail}` : `${head}${CLIP_MARKER}`;
}

interface SectionCaps {
	messageCapBytes?: number;
	toolResultCapBytes?: number;
}

function renderSection(msg: TranscriptContext["messages"][number], caps: SectionCaps): string | undefined {
	if (msg.role === "user") {
		const text = formatMessageContent(msg.content);
		if (!text) return undefined;
		return `User:\n${caps.messageCapBytes === undefined ? text : clipToBytes(text, caps.messageCapBytes)}`;
	}
	if (msg.role === "assistant") {
		const text = formatMessageContent(msg.content);
		if (!text) return undefined;
		return `Assistant:\n${caps.messageCapBytes === undefined ? text : clipToBytes(text, caps.messageCapBytes)}`;
	}
	if (msg.role === "toolResult") {
		const text = formatMessageContent(msg.content);
		return `Tool Result (${msg.toolName}):\n${caps.toolResultCapBytes === undefined ? text : clipToBytes(text, caps.toolResultCapBytes)}`;
	}
	return undefined;
}

export interface PromptBudgetOptions {
	/** UTF-8 byte cap for the prompt (default PROMPT_BUDGET_BYTES). */
	budgetBytes?: number;
	/** Bytes the caller appends after the prompt (the tools note), kept inside the budget. */
	reserveBytes?: number;
}

/** Clips a prompt that is sent as-is (a live-session turn) to the provider's byte budget. */
export function clipPromptText(text: string, options: PromptBudgetOptions = {}): string {
	const budget = Math.max(0, (options.budgetBytes ?? PROMPT_BUDGET_BYTES) - Math.max(0, options.reserveBytes ?? 0));
	return clipToBytes(text, budget);
}

/** Index of the message that holds the user's current input: the last user message that renders text. */
function currentInputIndex(messages: TranscriptContext["messages"]): number {
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg?.role === "user" && formatMessageContent(msg.content)) return i;
	}
	return -1;
}

/** The system prompt text of `context` (every system message replayed into one). */
export function currentSystemPromptText(context: TranscriptContext): string {
	return getCurrentSystemPrompt(context.messages);
}

/** The raw text of the user message `buildPromptText` protects as the current input (undefined when none). */
export function currentInputText(context: TranscriptContext): string | undefined {
	const index = currentInputIndex(context.messages);
	if (index < 0) return undefined;
	const text = formatMessageContent(context.messages[index]!.content);
	return text === "" ? undefined : text;
}

/** The image blocks of the user messages in `[from, to)`, in order. */
export function userImages(context: TranscriptContext, from: number, to = context.messages.length): AcpImageBlock[] {
	const images: AcpImageBlock[] = [];
	const end = Math.min(to, context.messages.length);
	for (let index = Math.max(0, from); index < end; index++) {
		const msg = context.messages[index];
		if (msg?.role !== "user" || !Array.isArray(msg.content)) continue;
		for (const item of msg.content) {
			if (typeof item !== "object" || item === null) continue;
			const block = item as { type?: unknown; data?: unknown; mimeType?: unknown };
			if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
				images.push({ type: "image", data: block.data, mimeType: block.mimeType });
			}
		}
	}
	return images;
}

/**
 * The images of the user messages that make up the current input: the last user message and the injected blocks right
 * before it. History images are not sent with a fresh session: the flattened text marks them as `[image]`.
 */
export function currentInputImages(context: TranscriptContext): AcpImageBlock[] {
	const index = currentInputIndex(context.messages);
	if (index < 0) return [];
	let start = index;
	while (start > 0 && context.messages[start - 1]?.role === "user") start--;
	return userImages(context, start, index + 1);
}

/** A built prompt and whether anything had to be clipped or dropped to fit the budget. */
export interface BuiltPrompt {
	readonly text: string;
	readonly clipped: boolean;
}

export function buildPromptText(context: TranscriptContext, options: PromptBudgetOptions = {}): string {
	return buildPromptTextDetailed(context, options).text;
}

export function buildPromptTextDetailed(context: TranscriptContext, options: PromptBudgetOptions = {}): BuiltPrompt {
	const messages = context.messages;
	const budget = Math.max(0, (options.budgetBytes ?? PROMPT_BUDGET_BYTES) - Math.max(0, options.reserveBytes ?? 0));
	const systemPrompt = getCurrentSystemPrompt(messages);
	const systemRaw = systemPrompt ? `System:\n${systemPrompt}` : undefined;

	// The current input is the last user message (with any consecutive injected blocks such as agentmemory's recall
	// right before it). Messages after it are the current run's tool results, which a fresh post-compaction session
	// still needs. None of the current input is dropped; if the transcript ends without a user message, the last
	// renderable message is pinned instead.
	const inputIndex = currentInputIndex(messages);
	let protectedSection: string | undefined;
	const tailBefore: string[] = [];
	const tailAfter: string[] = [];
	let historyEnd = messages.length;
	if (inputIndex >= 0) {
		protectedSection = renderSection(messages[inputIndex]!, {});
		let runStart = inputIndex;
		while (runStart > 0 && messages[runStart - 1]?.role === "user") runStart--;
		for (let i = runStart; i < inputIndex; i++) {
			const section = renderSection(messages[i]!, {
				messageCapBytes: HISTORY_MESSAGE_CAP_BYTES,
				toolResultCapBytes: TOOL_RESULT_CAP_BYTES,
			});
			if (section) tailBefore.push(section);
		}
		for (let i = inputIndex + 1; i < messages.length; i++) {
			const section = renderSection(messages[i]!, {
				messageCapBytes: HISTORY_MESSAGE_CAP_BYTES,
				toolResultCapBytes: CURRENT_TOOL_RESULT_CAP_BYTES,
			});
			if (section) tailAfter.push(section);
		}
		historyEnd = runStart;
	} else {
		for (let i = messages.length - 1; i >= 0; i--) {
			const section = renderSection(messages[i]!, {});
			if (section) {
				protectedSection = section;
				historyEnd = i;
				break;
			}
		}
	}

	let clipped = false;
	// System prompt: kept whole when it fits, clipped to its share when it alone would crowd out the current input.
	let systemSection = systemRaw;
	if (systemSection) {
		const systemCap = Math.max(0, Math.floor(budget * SYSTEM_BUDGET_SHARE));
		if (byteLength(systemSection) > systemCap) {
			systemSection = clipToBytes(systemSection, systemCap);
			clipped = true;
		}
	}

	// Reserve both omission markers upfront so a dropped section can never push the prompt over budget.
	const markerReserve =
		(historyEnd > 0 ? byteLength(HISTORY_OMITTED_MARKER) + SECTION_SEPARATOR_BYTES : 0) +
		(tailAfter.length > 0 ? byteLength(TOOL_RESULTS_OMITTED_MARKER) + SECTION_SEPARATOR_BYTES : 0);
	let remaining = Math.max(0, budget - markerReserve);
	const take = (section: string): boolean => {
		const cost = byteLength(section) + SECTION_SEPARATOR_BYTES;
		if (cost > remaining) return false;
		remaining -= cost;
		return true;
	};
	if (systemSection) {
		const cost = byteLength(systemSection) + SECTION_SEPARATOR_BYTES;
		if (cost > remaining) {
			systemSection =
				remaining > SECTION_SEPARATOR_BYTES
					? clipToBytes(systemSection, remaining - SECTION_SEPARATOR_BYTES)
					: undefined;
			clipped = true;
		}
		if (systemSection) remaining -= byteLength(systemSection) + SECTION_SEPARATOR_BYTES;
	}

	// The current input comes before the tool tail, with only the newest tool result reserved: the request must never
	// be pushed out by tool output. It is clipped from the middle only when it alone outgrows what is left (keeps tail
	// instructions such as compaction prompts).
	const newestTail = tailAfter[tailAfter.length - 1];
	const newestReserve = newestTail
		? Math.min(byteLength(newestTail) + SECTION_SEPARATOR_BYTES, Math.floor(remaining / 2))
		: 0;
	if (protectedSection) {
		const cap = Math.max(0, remaining - newestReserve - SECTION_SEPARATOR_BYTES);
		if (byteLength(protectedSection) > cap) {
			protectedSection = clipToBytes(protectedSection, cap);
			clipped = true;
		}
		remaining -= byteLength(protectedSection) + SECTION_SEPARATOR_BYTES;
	}

	// Current-run tool results, newest first: the latest output is what the model must act on. Older results are
	// dropped (with a marker) before the newest is lost.
	let tailOmitted = false;
	const keptAfter: string[] = [];
	for (let i = tailAfter.length - 1; i >= 0; i--) {
		const section = tailAfter[i]!;
		const cost = byteLength(section) + SECTION_SEPARATOR_BYTES;
		if (cost <= remaining) {
			keptAfter.unshift(section);
			remaining -= cost;
			continue;
		}
		tailOmitted = true;
		if (keptAfter.length === 0 && remaining > SECTION_SEPARATOR_BYTES + 256) {
			keptAfter.unshift(clipToBytes(section, remaining - SECTION_SEPARATOR_BYTES));
			remaining = 0;
		}
		break;
	}

	// Injected blocks right before the input (agentmemory recall), then history: both newest first.
	const keptBefore: string[] = [];
	for (let i = tailBefore.length - 1; i >= 0; i--) {
		const section = tailBefore[i]!;
		if (take(section)) keptBefore.unshift(section);
		else {
			clipped = true;
			break;
		}
	}
	const keptHistory: string[] = [];
	let historyOmitted = false;
	for (let i = historyEnd - 1; i >= 0; i--) {
		const section = renderSection(messages[i]!, {
			messageCapBytes: HISTORY_MESSAGE_CAP_BYTES,
			toolResultCapBytes: TOOL_RESULT_CAP_BYTES,
		});
		if (!section) continue;
		if (take(section)) keptHistory.unshift(section);
		else {
			historyOmitted = true;
			break;
		}
	}

	const sections: string[] = [];
	if (systemSection) sections.push(systemSection);
	if (historyOmitted) sections.push(HISTORY_OMITTED_MARKER);
	sections.push(...keptHistory, ...keptBefore);
	if (protectedSection) sections.push(protectedSection);
	if (tailOmitted) sections.push(TOOL_RESULTS_OMITTED_MARKER);
	sections.push(...keptAfter);
	return { text: sections.join(SECTION_SEPARATOR), clipped: clipped || historyOmitted || tailOmitted };
}

/**
 * The text of the last user message in `context`: what a new turn sends to a session that already has the history.
 * Consecutive trailing user messages (a prompt plus an injected block such as agentmemory's recall) go together.
 */
/** The text of every user message from `from` on (what a live or resumed session hasn't been sent yet), joined. */
export function userTextSince(context: TranscriptContext, from: number): string | undefined {
	const parts: string[] = [];
	for (let index = Math.max(0, from); index < context.messages.length; index++) {
		const msg = context.messages[index];
		if (msg?.role !== "user") continue;
		const text = formatMessageContent(msg.content);
		if (text) parts.push(text);
	}
	return parts.length > 0 ? parts.join("\n\n") : undefined;
}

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
