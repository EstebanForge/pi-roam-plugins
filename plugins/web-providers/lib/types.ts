export type JsonObject = Record<string, unknown>;

export type SearchResult = { title: string; url: string; snippet: string; metadata?: unknown };
export type SearchResponse = { provider: string; results: SearchResult[] };
export type ContentsAnswer = { url: string; content?: string; summary?: unknown; error?: string; metadata?: unknown };
export type ContentsResponse = { provider: string; answers: ContentsAnswer[] };
export type AnswerResponse = { provider: string; text: string; itemCount: number };
export type ResearchResponse = { provider: string; text: string };

export function trimSnippet(input: string | undefined, maxLength = 300): string {
	const text = (input ?? "").replace(/\s+/g, " ").trim();
	if (text.length <= maxLength) return text;
	return `${text.slice(0, maxLength - 1)}…`;
}

export function asObject(value: unknown): JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : {};
}

export function asArray(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

export function formatJson(value: unknown): string {
	return JSON.stringify(value, null, 2);
}
