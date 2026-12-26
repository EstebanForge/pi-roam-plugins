// Naming prompts, the mechanical first-message name Pi Roam gives a session, and the output sanitizer.

import type { AutoNameStyle } from "../config.ts";

/** How many characters Pi Roam's own first-message naming keeps (plugins/sessions/naming.ts). */
export const FIRST_MESSAGE_NAME_MAX = 100;

/** The mechanical name Pi Roam gives a session from its first message: whitespace and control characters collapsed, cut to 100 characters. */
export function nameFromFirstMessage(said: string): string {
	const words = said.replace(/[\s\p{Cc}]+/gu, " ").trim();
	if (words.length <= FIRST_MESSAGE_NAME_MAX) return words;
	const end = /[\uD800-\uDBFF]/.test(words[FIRST_MESSAGE_NAME_MAX - 1] ?? "") ? FIRST_MESSAGE_NAME_MAX - 1 : FIRST_MESSAGE_NAME_MAX;
	return words.slice(0, end).trimEnd();
}

/** Cuts `text` to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncateToMax(text: string, max: number): string {
	if (text.length <= max) return text;
	const end = /[\uD800-\uDBFF]/.test(text[max - 1] ?? "") ? max - 1 : max;
	return text.slice(0, end).trimEnd();
}

/** The system prompt for a naming style and language. */
export function systemPromptFor(style: AutoNameStyle, maxLength: number, language: string, projectName?: string): string {
	const lang = language.trim() === "" ? "en" : language.trim();
	if (style === "slug") {
		return `You name chat sessions. Reply with ONE kebab-case slug naming the session's topic: lowercase words separated by single hyphens, no quotes, no punctuation, at most ${maxLength} characters. Write the words in the language with BCP-47 tag "${lang}". Reply with the slug only.`;
	}
	if (style === "topic-project" && projectName !== undefined && projectName !== "") {
		return `You name chat sessions. Reply with ONE session name in the form "<topic>｜<project>", where <topic> is a short title of the session's topic and <project> is the given project name "${projectName}", at most ${maxLength} characters, no quotes. Write the topic in the language with BCP-47 tag "${lang}". Reply with the name only.`;
	}
	return `You name chat sessions. Reply with ONE short natural-language title that names the session's topic, in sentence case, without quotes, without trailing punctuation, at most ${maxLength} characters. Write it in the language with BCP-47 tag "${lang}". Reply with the title only.`;
}

/** The user prompt: the conversation excerpt the name is derived from. */
export function userPromptFor(input: {
	readonly firstUser: string;
	readonly assistant?: string;
	readonly recent?: readonly string[];
	readonly projectName?: string;
}): string {
	const parts: string[] = [];
	if (input.projectName !== undefined && input.projectName !== "") parts.push(`Project: ${input.projectName}`);
	parts.push(`First user message:\n${truncateToMax(input.firstUser, 2000)}`);
	if (input.assistant !== undefined && input.assistant.trim() !== "") parts.push(`First assistant reply:\n${truncateToMax(input.assistant.trim(), 2000)}`);
	if (input.recent !== undefined && input.recent.length > 0) {
		parts.push(`Recent user messages:\n${input.recent.map((text, i) => `${i + 1}. ${truncateToMax(text, 500)}`).join("\n")}`);
	}
	return parts.join("\n\n");
}

/** The model's reply cleaned to a name: one line, no labels, quotes, fences or trailing punctuation, capped. */
export function sanitizeName(raw: string, style: AutoNameStyle, maxLength: number): string | undefined {
	let text = raw.replace(/\r/g, "").trim();
	// Code fence: take its content.
	const fence = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(text);
	if (fence !== null) text = fence[1] ?? "";
	// First non-empty line.
	const line = text.split("\n").map((l) => l.trim()).find((l) => l !== "");
	if (line === undefined) return undefined;
	text = line;
	// A leading label like "Name:" / "Session:" / "Title:".
	text = text.replace(/^(?:session\s+name|session|name|title|slug)\s*:\s*/i, "");
	// Wrapping quotes, backticks or bold markers.
	text = text.replace(/^["'`*_]+|["'`*_]+$/g, "").trim();
	// Control characters, bidi overrides and other format characters (the zero-width joiner stays, for emoji), and runs
	// of whitespace.
	text = text
		.replace(/[\p{Cf}]/gu, (ch) => (ch === "\u200D" ? ch : ""))
		.replace(/[\p{Cc}]+/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
	if (text === "") return undefined;
	if (style === "slug") {
		text = text
			.toLowerCase()
			.replace(/[^\p{L}\p{N}]+/gu, "-")
			.replace(/^-+|-+$/g, "");
		if (text === "") return undefined;
		return truncateToMax(text, maxLength).replace(/-+$/, "") || undefined;
	}
	if (style === "natural") {
		text = text.replace(/[.!?,;:]+$/g, "").trim();
		if (text === "") return undefined;
	}
	return truncateToMax(text, maxLength);
}
