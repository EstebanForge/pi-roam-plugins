// The fold for a compaction prompt that is larger than the provider's prompt budget: pi-durable's compaction sends
// the whole serialized conversation as one `<conversation>…</conversation>` user message with the summarization
// instructions after it, and its SUMMARIZATION_PROMPT already asks the model to fold newer messages into an earlier
// summary ("If the conversation starts with an earlier summary, preserve its information and fold the newer messages
// into it"). So the oversized body is split into parts and summarized in order: each step re-sends the earlier summary
// as pi-durable's own compaction entry would, the next part of the conversation, and the same instructions. The last
// step's answer is the summary. Nothing here knows the provider or the CLI; it is pure text planning.

import { byteLength, prefixByBytes } from "./prompt-text.ts";
export {
	COMPACTION_OUTPUT_RESERVE_TOKENS,
	COMPACTION_PROMPT_RESERVE_TOKENS,
	windowPromptBudgetBytes,
} from "./prompt-budget.ts";

/** The markers pi-durable wraps a compaction request's conversation in. */
const CONVERSATION_OPEN = "<conversation>\n";
const CONVERSATION_CLOSE = "\n</conversation>\n\n";

/** pi-durable's compaction summary entry format: the earlier summary is a user message the model must fold in. */
export const FOLD_SUMMARY_PREFIX =
	"The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
export const FOLD_SUMMARY_SUFFIX = "\n</summary>";
const FOLD_SUMMARY_LABEL = "[User]: ";

/** Share of a fold step's content budget kept for the earlier summary carried into it. */
const SUMMARY_SHARE = 0.25;
/** Smallest part a fold may produce: below this the budget cannot hold a useful prompt. */
const MIN_PART_BYTES = 1024;

/** A compaction request's user text split at its markers: the serialized conversation and the tail after it. */
export interface CompactionParts {
	readonly body: string;
	readonly tail: string;
}

/**
 * Reads a pi-durable compaction prompt's user text (`<conversation>\n…\n</conversation>\n\n<instructions>`).
 * Returns undefined for any other text. The body may itself contain `</conversation>` (user text and tool results are
 * not escaped), so the last close marker is the boundary.
 */
export function parseCompactionPrompt(userText: string): CompactionParts | undefined {
	if (!userText.startsWith(CONVERSATION_OPEN)) return undefined;
	const end = userText.lastIndexOf(CONVERSATION_CLOSE);
	if (end < CONVERSATION_OPEN.length) return undefined;
	return {
		body: userText.slice(CONVERSATION_OPEN.length, end),
		tail: userText.slice(end + 1),
	};
}

/** The flattened text-only prompt for a system prompt and one user message (the format `buildPromptText` produces). */
export function flattenedPrompt(system: string, userText: string): string {
	return `System:\n${system}\n\nUser:\n${userText}`;
}

/** The message labels pi-durable's serialized conversation uses to start a message. */
const MESSAGE_LABELS = ["[User]: ", "[Assistant]: ", "[Assistant tool calls]: ", "[Tool result]: "];
const CONTINUATION_LABEL = "… [continued from the previous part of the same message]\n";

/** Whether `part` starts a serialized message (so the model knows who is speaking). */
function startsWithMessageLabel(part: string): boolean {
	const trimmed = part.trimStart();
	return MESSAGE_LABELS.some((label) => trimmed.startsWith(label));
}

/**
 * The user text of one fold step: the earlier summary (as pi-durable's compaction entry writes it), this part of the
 * conversation, and the original tail (the close marker and the summarization instructions, focus included). A part
 * that begins inside a message (a hard split of a long tool result) is labelled so its text is not read as the model's
 * own instructions.
 */
export function foldUserText(part: string, tail: string, previousSummary: string | undefined): string {
	const summaryBlock =
		previousSummary === undefined
			? ""
			: `${FOLD_SUMMARY_LABEL}${FOLD_SUMMARY_PREFIX}${previousSummary}${FOLD_SUMMARY_SUFFIX}\n\n`;
	const continued = previousSummary !== undefined && !startsWithMessageLabel(part) ? CONTINUATION_LABEL : "";
	return `${CONVERSATION_OPEN}${summaryBlock}${continued}${part}\n${tail}`;
}

/** Byte length of `text` clipped to `maxBytes` UTF-8 bytes without splitting a surrogate pair. */
export function clipToBytes(text: string, maxBytes: number): string {
	if (maxBytes <= 0) return "";
	if (byteLength(text) <= maxBytes) return text;
	const marker = "\n… [summary truncated to fit the fold budget]";
	const room = Math.max(0, maxBytes - byteLength(marker));
	if (room <= 0) return prefixByBytes(marker, maxBytes);
	return `${prefixByBytes(text, room)}${marker}`;
}

/**
 * Splits `body` into parts of at most `maxBytes` UTF-8 bytes, preferring the last `\n\n` boundary, then the last `\n`,
 * and only then a hard cut. Always makes progress: every part is non-empty.
 */
export function splitByBudget(body: string, maxBytes: number): string[] {
	if (maxBytes <= 0) return [body];
	if (byteLength(body) <= maxBytes) return [body];
	const parts: string[] = [];
	let rest = body;
	while (byteLength(rest) > maxBytes) {
		let cut = prefixByBytes(rest, maxBytes).length;
		if (cut <= 0) break;
		// Prefer a clean boundary in the last third of the window; never cut so early that a part becomes empty.
		const floor = Math.floor(cut * 0.66);
		const window = rest.slice(floor, cut);
		let boundary = -1;
		for (const label of MESSAGE_LABELS) {
			const at = window.lastIndexOf(`\n\n${label}`);
			if (at > boundary) boundary = at;
		}
		if (boundary >= 0 && floor + boundary > 0) {
			// Cut before the blank line, so the next part starts with the speaker's label.
			cut = floor + boundary;
		} else {
			const paragraph = window.lastIndexOf("\n\n");
			if (paragraph >= 0 && floor + paragraph + 2 > 0) {
				cut = floor + paragraph + 2;
			} else {
				const line = window.lastIndexOf("\n");
				if (line >= 0 && floor + line + 1 > 0) cut = floor + line + 1;
			}
		}
		if (cut <= 0) break;
		parts.push(rest.slice(0, cut));
		rest = rest.slice(cut);
	}
	if (rest !== "") parts.push(rest);
	return parts;
}

/** One fold step as the stream sends it. */
export interface FoldStep {
	readonly index: number;
	readonly count: number;
	/** The flattened prompt for this step. */
	readonly prompt: string;
	/** Bytes of the prompt (never above the budget the plan was made for). */
	readonly bytes: number;
}

/** The fold plan for a compaction prompt that does not fit one call. */
export interface CompactionFoldPlan {
	readonly budgetBytes: number;
	readonly parts: readonly string[];
	/** Bytes the earlier summary may take in a step after the first. */
	readonly summaryReserveBytes: number;
}

/**
 * Plans a fold for a compaction prompt, or returns undefined when the prompt fits one call (or the budget is too small
 * to hold a useful fold, in which case the caller keeps its usual clipping).
 */
export function planCompactionFold(params: {
	system: string;
	body: string;
	tail: string;
	budgetBytes: number;
}): CompactionFoldPlan | undefined {
	const { system, body, tail, budgetBytes } = params;
	if (byteLength(flattenedPrompt(system, foldUserText(body, tail, undefined))) <= budgetBytes) return undefined;
	// Fixed cost of a step: the flattened wrapper, the conversation open, the newline before the tail, and the tail.
	const fixed = byteLength(flattenedPrompt(system, foldUserText("", tail, undefined)));
	const content = budgetBytes - fixed;
	if (content <= 0) return undefined;
	const summaryReserveBytes = Math.floor(content * SUMMARY_SHARE);
	const partBudget = content - summaryReserveBytes;
	if (partBudget < MIN_PART_BYTES) return undefined;
	const parts = splitByBudget(body, partBudget);
	if (parts.length <= 1) return undefined;
	return { budgetBytes, parts, summaryReserveBytes };
}

/**
 * The prompt for fold step `index`, carrying `previousSummary` (clipped to the plan's reserve) from the step before.
 * The prompt never exceeds the plan's budget: the summary is clipped until it fits.
 */
export function foldStep(
	system: string,
	plan: CompactionFoldPlan,
	parts: readonly string[],
	tail: string,
	index: number,
	previousSummary: string | undefined,
): FoldStep {
	const part = parts[index];
	if (part === undefined) throw new Error(`fold step ${index} has no part`);
	let summary = previousSummary;
	for (;;) {
		const userText = foldUserText(part, tail, summary);
		const prompt = flattenedPrompt(system, userText);
		const bytes = byteLength(prompt);
		if (bytes <= plan.budgetBytes) {
			return { index, count: parts.length, prompt, bytes };
		}
		if (summary === undefined || summary === "") break;
		const overflow = bytes - plan.budgetBytes;
		summary = clipToBytes(summary, Math.max(0, byteLength(summary) - overflow));
		if (summary === "") summary = undefined;
	}
	// No summary fits: the part itself is larger than the plan's budget, which is a planning bug.
	throw new Error(`compaction fold step ${index} cannot fit the ${plan.budgetBytes}-byte budget`);
}

