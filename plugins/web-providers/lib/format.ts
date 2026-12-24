// Result formatting ported from pi-web-providers: search and answer sections grouped per query, contents answers,
// markdown escaping, and truncation that saves the full text to a temp file when the output is too large.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnswerResponse, ContentsResponse, SearchResponse } from "./types.ts";

const MAX_LINES = 2000;
const MAX_BYTES = 50_000;

export function cleanSingleLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

export function escapeMarkdownText(text: string): string {
	return text.replaceAll("\\", "\\\\").replaceAll("*", "\\*").replaceAll("_", "\\_").replaceAll("`", "\\`").replaceAll("#", "\\#").replaceAll("[", "\\[").replaceAll("]", "\\]");
}

function escapeMarkdownLinkLabel(text: string): string {
	return cleanSingleLine(text).replaceAll("\\", "\\\\").replaceAll("]", "\\]");
}

function markdownLink(label: string, url: string): string {
	return `[${escapeMarkdownLinkLabel(label)}](<${url}>)`;
}

function formatSearchResponseMarkdown(response: SearchResponse): string {
	if (response.results.length === 0) return "No results found.";
	return response.results
		.map((result, index) => {
			const lines = [`${index + 1}. ${markdownLink(result.title, result.url)}`];
			if (result.snippet) lines.push(`   ${escapeMarkdownText(cleanSingleLine(result.snippet))}`);
			return lines.join("\n");
		})
		.join("\n\n");
}

export type SearchOutcome = { query: string; response?: SearchResponse; error?: string };

export function formatSearchResponses(outcomes: readonly SearchOutcome[]): string {
	return outcomes
		.map((outcome, index) => {
			const body = outcome.response ? formatSearchResponseMarkdown(outcome.response) : `Search failed: ${outcome.error ?? "Unknown error."}`;
			if (outcomes.length === 1) return body;
			return `## Query ${index + 1}: "${escapeMarkdownText(cleanSingleLine(outcome.query))}"\n\n${body}`;
		})
		.join("\n\n");
}

export type AnswerOutcome = { query: string; response?: AnswerResponse; error?: string };

export function formatAnswerResponses(outcomes: readonly AnswerOutcome[]): string {
	return outcomes
		.map((outcome, index) => {
			const body = outcome.response ? outcome.response.text : `Answer failed: ${outcome.error ?? "Unknown error."}`;
			if (outcomes.length === 1) return body;
			return `## Question ${index + 1}: "${escapeMarkdownText(cleanSingleLine(outcome.query))}"\n\n${body}`;
		})
		.join("\n\n");
}

function renderUnknown(value: unknown): string {
	if (typeof value === "string") return value.trim();
	if (value === undefined) return "";
	return `\`\`\`json\n${JSON.stringify(value, null, 2).trim()}\n\`\`\``;
}

export function formatContentsResponse(response: ContentsResponse): string {
	if (response.answers.length === 0) return "No contents found.";
	return (
		response.answers
			.map((answer, index) => {
				const heading = answer.error !== undefined ? `Error: ${answer.url || "Untitled"}` : answer.url || "Untitled";
				const lines = [`## ${index + 1}. ${heading}`];
				const body = answer.error !== undefined ? answer.error.trim() : (answer.content?.trim() ?? "");
				if (body) lines.push("", body);
				if (answer.summary !== undefined) {
					const summaryText = renderUnknown(answer.summary);
					if (summaryText) lines.push("", "### Summary", "", summaryText);
				}
				return lines.join("\n").trimEnd();
			})
			.join("\n\n")
			.trim() || "No contents found."
	);
}

/** Cap `text` at 2000 lines or 50 KB; the full text goes to a temp file and the cap note names its path. */
export function truncateAndSave(text: string, prefix: string): string {
	const lines = text.split("\n");
	const bytes = Buffer.byteLength(text, "utf-8");
	if (lines.length <= MAX_LINES && bytes <= MAX_BYTES) return text;
	let kept = lines.slice(0, MAX_LINES);
	while (kept.length > 1 && Buffer.byteLength(kept.join("\n"), "utf-8") > MAX_BYTES) kept = kept.slice(0, -1);
	if (kept.length === 1 && Buffer.byteLength(kept[0] ?? "", "utf-8") > MAX_BYTES) {
		// A single line over the byte cap: slice it by bytes (whole code points) so the output is not empty.
		const bytes = Buffer.from(kept[0] ?? "", "utf-8");
		let text = bytes.subarray(0, MAX_BYTES).toString("utf-8");
		while (text.endsWith("\uFFFD")) text = text.slice(0, -1);
		kept = [text];
	}
	const dir = join(tmpdir(), `pi-roam-web-providers-${prefix}-${Date.now()}`);
	mkdirSync(dir, { recursive: true });
	const fullPath = join(dir, "output.txt");
	writeFileSync(fullPath, text, "utf-8");
	const keptText = kept.join("\n");
	return `${keptText}\n\n[Output truncated: ${kept.length} of ${lines.length} lines (${Buffer.byteLength(keptText, "utf-8")} of ${bytes} bytes). Full output saved to: ${fullPath}]`;
}
