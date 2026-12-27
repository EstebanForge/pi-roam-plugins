// The Brave provider ported from pi-web-providers: search (web, llm_context, news, videos and images modes; the
// places mode is not carried), answer and research over the Brave API. Search uses the search key, answer and
// research the answers key.

import { runWithExecutionPolicy } from "./http.ts";
import { type AnswerResponse, type JsonObject, type ResearchResponse, type SearchResponse, asArray, asObject, asString, trimSnippet } from "./types.ts";

const DEFAULT_BASE_URL = "https://api.search.brave.com";

export type BraveRequest = {
	baseUrl?: string;
	apiKey: string;
	settings: { requestTimeoutMs: number; retryCount: number; retryDelayMs: number; researchTimeoutMs?: number };
	signal?: AbortSignal;
};

function base(request: BraveRequest): string {
	return (request.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function clamp(n: number, max = 20): number {
	return Math.max(1, Math.min(max, Math.trunc(n || 0)));
}

function obj(value: unknown): JsonObject {
	return asObject(value);
}

function arr(value: unknown): unknown[] {
	return asArray(value);
}

function str(value: unknown): string | undefined {
	return asString(value);
}

function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function pick(source: JsonObject, allowed: readonly string[]): JsonObject {
	return Object.fromEntries(allowed.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]));
}

function mergeOptions(options: JsonObject, key: string, allowed: readonly string[]): JsonObject {
	return pick({ ...obj(options.common), ...obj(options[key]) }, allowed);
}

function headers(key: string, json = false): Record<string, string> {
	const result: Record<string, string> = { "X-Subscription-Token": key };
	if (json) result["content-type"] = "application/json";
	return result;
}

function url(request: BraveRequest, path: string, params: Record<string, unknown>): URL {
	const u = new URL(`${base(request)}${path}`);
	for (const [k, v] of Object.entries(params)) {
		if (v !== undefined) u.searchParams.set(k, Array.isArray(v) ? v.join(",") : String(v));
	}
	return u;
}

async function httpError(response: Response): Promise<string> {
	const text = (await response.text()).trim();
	return `Brave API request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ""})${text ? `: ${text}` : "."}`;
}

function readMode(value: unknown): "web" | "llm_context" | "news" | "videos" | "images" {
	return value === "llm_context" || value === "news" || value === "videos" || value === "images" ? value : "web";
}

function collectLlmContextEntries(grounding: JsonObject): JsonObject[] {
	const entries: JsonObject[] = [];
	for (const value of [grounding.generic, grounding.map]) {
		entries.push(...arr(value).map(obj));
	}
	const poi = Array.isArray(grounding.poi) ? grounding.poi.map(obj) : [obj(grounding.poi)];
	entries.push(...poi.filter((entry) => Object.keys(entry).length > 0));
	return entries;
}

const WEB_KEYS = ["country", "search_lang", "ui_lang", "freshness", "safesearch", "spellcheck", "goggles", "extra_snippets", "offset", "enable_rich_callback"] as const;
const LLM_CONTEXT_KEYS = [
	"count",
	"maximum_number_of_urls",
	"maximum_number_of_tokens",
	"maximum_number_of_snippets",
	"maximum_number_of_tokens_per_url",
	"maximum_number_of_snippets_per_url",
	"context_threshold_mode",
	"enable_local",
	"enable_source_metadata",
	"country",
	"search_lang",
	"ui_lang",
	"freshness",
	"safesearch",
	"spellcheck",
	"goggles",
] as const;
const NEWS_KEYS = ["country", "search_lang", "ui_lang", "freshness", "safesearch", "spellcheck", "goggles", "extra_snippets", "offset", "count"] as const;
const VIDEO_KEYS = ["country", "search_lang", "ui_lang", "freshness", "safesearch", "spellcheck", "offset", "count"] as const;
const IMAGE_KEYS = ["country", "search_lang", "ui_lang", "safesearch", "spellcheck", "count"] as const;

export async function braveSearch(query: string, maxResults: number, defaults: JsonObject, options: JsonObject | undefined, request: BraveRequest): Promise<SearchResponse> {
	const callOptions: JsonObject = { ...defaults, ...(options ?? {}) };
	const mode = readMode(callOptions.mode);
	return await runWithExecutionPolicy(
		"Brave search",
		async (signal) => {
			const req = { ...request, signal };
			if (mode === "llm_context") return await llmContext(query, maxResults, req, callOptions);
			if (mode === "news") return await news(query, maxResults, req, callOptions);
			if (mode === "videos") return await videos(query, maxResults, req, callOptions);
			if (mode === "images") return await images(query, maxResults, req, callOptions);
			return await web(query, maxResults, req, callOptions);
		},
		request.settings,
		request.signal,
	);
}

async function web(query: string, maxResults: number, request: BraveRequest, options: JsonObject): Promise<SearchResponse> {
	const params = { q: query, count: clamp(maxResults), text_decorations: false, ...mergeOptions(options, "web", WEB_KEYS) };
	const r = await fetch(url(request, "/res/v1/web/search", params), { headers: headers(request.apiKey), signal: request.signal });
	if (!r.ok) throw new Error(await httpError(r));
	const p = obj(await r.json());
	return {
		provider: "brave",
		results: arr(obj(p.web).results)
			.map((raw) => {
				const x = obj(raw);
				const u = str(x.url) ?? "";
				return { title: str(x.title) || u || "Untitled", url: u, snippet: trimSnippet(str(x.description) ?? arr(x.extra_snippets).join(" ")) };
			})
			.slice(0, clamp(maxResults)),
	};
}

async function llmContext(query: string, maxResults: number, request: BraveRequest, options: JsonObject): Promise<SearchResponse> {
	const params = {
		q: query,
		count: clamp(maxResults),
		maximum_number_of_urls: clamp(maxResults),
		maximum_number_of_tokens: 8192,
		enable_source_metadata: true,
		...mergeOptions(options, "llmContext", LLM_CONTEXT_KEYS),
	};
	const r = await fetch(url(request, "/res/v1/llm/context", params), { headers: headers(request.apiKey), signal: request.signal });
	if (!r.ok) throw new Error(await httpError(r));
	const p = obj(await r.json());
	return {
		provider: "brave",
		results: collectLlmContextEntries(obj(p.grounding))
			.map((x) => {
				const snippets = arr(x.snippets).map(String);
				const source = obj(x.source);
				const u = str(x.url) ?? str(source.url) ?? "";
				return {
					title: str(x.title) ?? str(x.name) ?? str(source.title) ?? (u || "Untitled"),
					url: u,
					snippet: trimSnippet(snippets.join("\n\n"), 1200),
				};
			})
			.slice(0, clamp(maxResults)),
	};
}

async function news(query: string, maxResults: number, request: BraveRequest, options: JsonObject): Promise<SearchResponse> {
	const params = { q: query, count: clamp(maxResults, 50), ...mergeOptions(options, "news", NEWS_KEYS) };
	const r = await fetch(url(request, "/res/v1/news/search", params), { headers: headers(request.apiKey), signal: request.signal });
	if (!r.ok) throw new Error(await httpError(r));
	const p = obj(await r.json());
	return {
		provider: "brave",
		results: arr(p.results)
			.map((raw) => {
				const x = obj(raw);
				const u = str(x.url) ?? "";
				const source = str(x.source) ?? str(x.source_name);
				return {
					title: str(x.title) || u || "Untitled",
					url: u,
					snippet: trimSnippet([str(x.description) ?? arr(x.extra_snippets).join(" "), source, str(x.age) ?? str(x.page_age)].filter(Boolean).join(" — ")),
				};
			})
			.slice(0, clamp(maxResults, 50)),
	};
}

async function videos(query: string, maxResults: number, request: BraveRequest, options: JsonObject): Promise<SearchResponse> {
	const params = { q: query, count: clamp(maxResults, 50), ...mergeOptions(options, "videos", VIDEO_KEYS) };
	const r = await fetch(url(request, "/res/v1/videos/search", params), { headers: headers(request.apiKey), signal: request.signal });
	if (!r.ok) throw new Error(await httpError(r));
	const p = obj(await r.json());
	return {
		provider: "brave",
		results: arr(p.results)
			.map((raw) => {
				const x = obj(raw);
				const u = str(x.url) ?? "";
				const video = obj(x.video);
				const views = num(video.views);
				return {
					title: str(x.title) || u || "Untitled",
					url: u,
					snippet: trimSnippet(
						[str(x.description), str(video.creator) ?? str(x.creator), str(video.duration) ?? str(x.duration), views ? `${views} views` : undefined, str(x.age) ?? str(x.page_age)]
							.filter(Boolean)
							.join(" — "),
					),
				};
			})
			.slice(0, clamp(maxResults, 50)),
	};
}

async function images(query: string, maxResults: number, request: BraveRequest, options: JsonObject): Promise<SearchResponse> {
	const params = { q: query, count: clamp(maxResults), ...mergeOptions(options, "images", IMAGE_KEYS) };
	const r = await fetch(url(request, "/res/v1/images/search", params), { headers: headers(request.apiKey), signal: request.signal });
	if (!r.ok) throw new Error(await httpError(r));
	const p = obj(await r.json());
	return {
		provider: "brave",
		results: arr(p.results)
			.map((raw) => {
				const x = obj(raw);
				const props = obj(x.properties);
				const page = str(x.url) ?? str(x.source) ?? str(props.url) ?? "";
				const image = str(props.url);
				return {
					title: str(x.title) || page || "Untitled",
					url: page || image || "",
					snippet: trimSnippet([str(x.description), str(x.publisher), image].filter(Boolean).join(" — ")),
				};
			})
			.slice(0, clamp(maxResults)),
	};
}

// --- Brave Answers (answer and research) ---

function buildAnswerRequest(raw: JsonObject): JsonObject {
	const webSearchOptions = pick(raw, ["country", "language", "safesearch", "enable_entities", "enable_citations"]);
	if (webSearchOptions.enable_citations === undefined) webSearchOptions.enable_citations = true;
	const stream = webSearchOptions.enable_citations === true || webSearchOptions.enable_entities === true;
	return { stream, ...pick(raw, ["model", "max_completion_tokens", "metadata", "seed"]), web_search_options: webSearchOptions };
}

function buildResearchRequest(raw: JsonObject): JsonObject {
	const webSearchOptions = pick(raw, [
		"country",
		"language",
		"safesearch",
		"enable_entities",
		"research_allow_thinking",
		"research_maximum_number_of_tokens_per_query",
		"research_maximum_number_of_queries",
		"research_maximum_number_of_iterations",
		"research_maximum_number_of_seconds",
		"research_maximum_number_of_results_per_query",
	]);
	webSearchOptions.enable_research = true;
	webSearchOptions.enable_citations = false;
	return { stream: true, ...pick(raw, ["model", "max_completion_tokens", "metadata", "seed"]), web_search_options: webSearchOptions };
}

type ParsedAnswer = { answer: string; citations: { title?: string; url?: string }[] };

const BRAVE_STRUCTURED_TAGS = new Set(["analyzing", "answer", "blindspots", "citation", "enum_item", "progress", "queries", "thinking", "usage"]);

function readBraveTagStart(text: string, tagStart: number): { tag: string; jsonStart: number } | undefined {
	const match = /^<([A-Za-z_][A-Za-z0-9_-]*)(>)?[{[]/.exec(text.slice(tagStart));
	if (!match) return undefined;
	const tag = match[1] as string;
	if (!BRAVE_STRUCTURED_TAGS.has(tag)) return undefined;
	return { tag, jsonStart: tagStart + match[0].length - 1 };
}

function findJsonValueEnd(text: string, start: number): number {
	const first = text[start];
	const closing = first === "{" ? "}" : first === "[" ? "]" : undefined;
	if (!closing) return -1;
	const stack: string[] = [];
	let inString = false;
	let escaped = false;
	for (let index = start; index < text.length; index++) {
		const char = text[index];
		if (escaped) {
			escaped = false;
			continue;
		}
		if (char === "\\") {
			escaped = true;
			continue;
		}
		if (char === '"') {
			inString = !inString;
			continue;
		}
		if (inString) continue;
		if (char === "{") stack.push("}");
		else if (char === "[") stack.push("]");
		else if (char === "}" || char === "]") {
			if (stack.pop() !== char) return -1;
			if (stack.length === 0) return index;
		}
	}
	return -1;
}

/** Strip Brave's structured tags from `text`, keeping the answer prose and collecting citations. */
export function extractBraveTags(text: string): ParsedAnswer {
	const citations: { title?: string; url?: string }[] = [];
	let cleaned = "";
	let offset = 0;
	while (offset < text.length) {
		const tagStart = text.indexOf("<", offset);
		if (tagStart === -1) {
			cleaned += text.slice(offset);
			break;
		}
		const parsedTag = readBraveTagStart(text, tagStart);
		if (!parsedTag) {
			cleaned += text.slice(offset, tagStart + 1);
			offset = tagStart + 1;
			continue;
		}
		const jsonEnd = findJsonValueEnd(text, parsedTag.jsonStart);
		if (jsonEnd === -1) {
			cleaned += text.slice(offset);
			break;
		}
		cleaned += text.slice(offset, tagStart);
		const json = text.slice(parsedTag.jsonStart, jsonEnd + 1);
		try {
			const parsed = obj(JSON.parse(json));
			if (parsedTag.tag === "answer") cleaned += str(parsed.answer) ?? str(parsed.text) ?? "";
			else if (parsedTag.tag === "citation") citations.push({ title: str(parsed.title), url: str(parsed.url) });
			else if (parsedTag.tag === "enum_item") cleaned += str(parsed.original_tokens) ?? str(parsed.name) ?? str(parsed.href) ?? "";
		} catch {
			// A malformed tag: drop it and keep going.
		}
		const closing = `</${parsedTag.tag}>`;
		const abbreviatedClosing = `</${parsedTag.tag}`;
		if (text.startsWith(closing, jsonEnd + 1)) offset = jsonEnd + 1 + closing.length;
		else if (text.startsWith(abbreviatedClosing, jsonEnd + 1)) offset = jsonEnd + 1 + abbreviatedClosing.length;
		else offset = jsonEnd + 1;
	}
	const seen = new Set<string>();
	const deduped = citations.filter((citation) => {
		const key = citation.url ?? citation.title;
		if (!key || seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return { answer: cleaned, citations: deduped };
}

function parseAnswerStream(text: string): ParsedAnswer {
	let rawAnswer = "";
	for (const line of text.split(/\r?\n/)) {
		const data = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
		if (!data || data === "[DONE]") continue;
		try {
			const parsed = obj(JSON.parse(data));
			const choice = obj(arr(parsed.choices)[0]);
			const delta = str(obj(choice.delta).content);
			if (delta) rawAnswer += delta;
		} catch {
			rawAnswer += data;
		}
	}
	return extractBraveTags(rawAnswer);
}

function parseAnswerJson(text: string): ParsedAnswer {
	const payload = obj(JSON.parse(text));
	const choice = obj(arr(payload.choices)[0]);
	const content = str(obj(choice.message).content) ?? "";
	return extractBraveTags(content);
}

async function completion(input: string, request: BraveRequest, body: JsonObject): Promise<AnswerResponse> {
	const payload: JsonObject = { model: "brave", messages: [{ role: "user", content: input }], ...body };
	const response = await fetch(`${base(request)}/res/v1/chat/completions`, {
		method: "POST",
		headers: headers(request.apiKey, true),
		body: JSON.stringify(payload),
		signal: request.signal,
	});
	if (!response.ok) throw new Error(await httpError(response));
	const text = await response.text();
	const parsed = payload.stream === false ? parseAnswerJson(text) : parseAnswerStream(text);
	const lines = [parsed.answer.trim() || text.trim()];
	if (parsed.citations.length > 0) {
		lines.push("", "Sources:");
		parsed.citations.forEach((citation, index) => {
			lines.push(`${index + 1}. ${citation.title ?? citation.url ?? "Source"}`);
			if (citation.url) lines.push(`   ${citation.url}`);
		});
	}
	return { provider: "brave", text: lines.join("\n").trimEnd(), itemCount: parsed.citations.length };
}

export async function braveAnswer(query: string, defaults: JsonObject, options: JsonObject | undefined, request: BraveRequest): Promise<AnswerResponse> {
	const raw = { ...defaults, ...(options ?? {}) };
	return await runWithExecutionPolicy("Brave answer", (signal) => completion(query, { ...request, signal }, buildAnswerRequest(raw)), request.settings, request.signal);
}

export async function braveResearch(input: string, defaults: JsonObject, options: JsonObject | undefined, request: BraveRequest): Promise<ResearchResponse> {
	const raw = { ...defaults, ...(options ?? {}) };
	// Research runs long: the research timeout bounds it and it is never retried (a retry would start a new paid run).
	const settings = {
		requestTimeoutMs: request.settings.researchTimeoutMs ?? request.settings.requestTimeoutMs,
		retryCount: 0,
		retryDelayMs: 0,
	};
	const result = await runWithExecutionPolicy("Brave research", (signal) => completion(input, { ...request, signal }, buildResearchRequest(raw)), settings, request.signal);
	return { provider: "brave", text: result.text };
}
