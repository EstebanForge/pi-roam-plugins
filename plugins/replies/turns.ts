// The talk of a conversation as a small request quotes it: what was said to the agent and what it finally answered, read
// off the conversation's entries.
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/worker";

/** A turn of a conversation. */
export type Turn = { readonly by: "user" | "agent"; readonly text: string };

/**
 * The turn `entry` is: an answer that called no tool, or what was said to the agent, by `people` alone or by `anyone` (a
 * plugin and another agent too).
 */
export function turnOf(entry: EntryRecord, from: "people" | "anyone"): Turn | undefined {
	const message = entry.model?.[0];
	if (message?.role === "assistant") {
		if (message.content.some((part) => part.type === "toolCall")) return undefined;
		const text = textOf(message.content);
		return text === "" ? undefined : { by: "agent", text };
	}
	const author = inputAuthor(entry);
	if (author === undefined || (from === "people" && author.kind !== "person")) return undefined;
	const text = saidIn(entry);
	return text === "" ? undefined : { by: "user", text };
}

/** The said words of input `entry`, without its sender block and expansions. */
export function saidIn(entry: EntryRecord): string {
	const message = entry.model?.[0];
	if (message?.role !== "user" || typeof message.content === "string") return "";
	return textOf(saidParts(message.content, entry));
}

/** The words of a message's parts. */
export function textOf(parts: readonly { readonly type: string; readonly text?: string }[]): string {
	return parts
		.map((part) => (part.type === "text" ? (part.text ?? "") : ""))
		.join("")
		.trim();
}
