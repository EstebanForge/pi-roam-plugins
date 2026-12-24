// The Exa provider ported from pi-web-providers: search, contents, answer and research over the Exa HTTP API
// (`https://api.exa.ai`, `x-api-key` auth).

import { runWithExecutionPolicy } from "./http.ts";
import { type AnswerResponse, type ContentsAnswer, type ContentsResponse, type JsonObject, type ResearchResponse, type SearchResponse, asArray, asObject, asString, formatJson, trimSnippet } from "./types.ts";

const DEFAULT_BASE_URL = "https://api.exa.ai";

export type ExaRequest = {
	baseUrl?: string;
	apiKey: string;
	settings: { requestTimeoutMs: number; retryCount: number; retryDelayMs: number; researchTimeoutMs: number; researchPollIntervalMs: number };
	signal?: AbortSignal;
};

function base(request: ExaRequest): string {
	return (request.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

async function call<T>(request: ExaRequest, path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
	const response = await fetch(`${base(request)}${path}`, {
		method,
		headers: { "x-api-key": request.apiKey, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
		signal: request.signal,
	});
	if (!response.ok) {
		const text = (await response.text()).trim();
		throw new Error(`Exa API request failed (${response.status}${response.statusText ? ` ${response.statusText}` : ""})${text ? `: ${text}` : "."}`);
	}
	return (await response.json()) as T;
}

export async function exaSearch(query: string, maxResults: number, defaults: JsonObject, options: JsonObject | undefined, request: ExaRequest): Promise<SearchResponse> {
	const body = { ...defaults, ...(options ?? {}), query, numResults: maxResults };
	const response = await runWithExecutionPolicy("Exa search", (signal) => call<{ results?: unknown[] }>({ ...request, signal }, "/search", "POST", body), request.settings, request.signal);
	const results = asArray(response.results)
		.slice(0, maxResults)
		.map((raw) => {
			const result = asObject(raw);
			const url = asString(result.url) ?? "";
			return {
				title: asString(result.title) ?? (url || "Untitled"),
				url,
				snippet: trimSnippet(
					asString(result.text) ?? (Array.isArray(result.highlights) ? result.highlights.join(" ") : asString(result.summary) ?? ""),
				),
			};
		});
	return { provider: "exa", results };
}

export async function exaContents(urls: readonly string[], options: JsonObject | undefined, request: ExaRequest): Promise<ContentsResponse> {
	const body = { urls, ...(options ?? {}) };
	const response = await runWithExecutionPolicy("Exa contents", (signal) => call<{ results?: unknown[] }>({ ...request, signal }, "/contents", "POST", body), request.settings, request.signal);
	const results = asArray(response.results).map(asObject);
	// Match on the result's url (or id) first: Exa may omit a failed URL, and matching by index would then attribute
	// one page's text to another.
	const byKey = new Map<string, JsonObject>();
	for (const entry of results) {
		const key = asString(entry.url) ?? asString(entry.id);
		if (key !== undefined) byKey.set(key, entry);
	}
	const answers: ContentsAnswer[] = urls.map((url, index) => {
		const entry = byKey.get(url) ?? results[index];
		if (entry === undefined) return { url, error: "No content returned for this URL." };
		const content = asString(entry.text);
		return {
			url,
			...(content === undefined ? {} : { content }),
			...(entry.summary === undefined ? {} : { summary: entry.summary }),
			metadata: entry,
		};
	});
	return { provider: "exa", answers };
}

export async function exaAnswer(query: string, options: JsonObject | undefined, request: ExaRequest): Promise<AnswerResponse> {
	const body = { query, stream: false, text: false, model: "exa", ...(options ?? {}) };
	const response = await runWithExecutionPolicy("Exa answer", (signal) => call<{ answer?: unknown; citations?: unknown[] }>({ ...request, signal }, "/answer", "POST", body), request.settings, request.signal);
	const lines: string[] = [typeof response.answer === "string" ? response.answer : formatJson(response.answer)];
	const citations = asArray(response.citations);
	if (citations.length > 0) {
		lines.push("", "Sources:");
		for (const [index, raw] of citations.entries()) {
			const citation = asObject(raw);
			lines.push(`${index + 1}. ${asString(citation.title) ?? asString(citation.url) ?? "Untitled"}`);
			lines.push(`   ${asString(citation.url) ?? ""}`);
		}
	}
	return { provider: "exa", text: lines.join("\n").trimEnd(), itemCount: citations.length };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("Aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error("Aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** Exa research: create the task, then poll until it completes, fails, cancels or the research timeout passes. */
export async function exaResearch(instructions: string, options: JsonObject | undefined, request: ExaRequest): Promise<ResearchResponse> {
	const body = { instructions, model: "exa-research-fast", ...(options ?? {}) };
	// Create is not retried: a retry after a timeout would start a second paid research job.
	const created = await runWithExecutionPolicy(
		"Exa research",
		(signal) => call<{ researchId?: string; id?: string }>({ ...request, signal }, "/research/v1", "POST", body),
		{ ...request.settings, retryCount: 0 },
		request.signal,
	);
	const id = created.researchId ?? created.id;
	if (!id) throw new Error("Exa research did not return a research id.");
	const deadline = Date.now() + request.settings.researchTimeoutMs;
	while (Date.now() < deadline) {
		await sleep(request.settings.researchPollIntervalMs, request.signal);
		const result = await runWithExecutionPolicy(
			"Exa research poll",
			(signal) => call<{ status?: string; output?: { content?: unknown }; error?: string }>({ ...request, signal }, `/research/v1/${encodeURIComponent(id)}?events=false`, "GET"),
			request.settings,
			request.signal,
		);
		if (result.status === "completed") {
			const content = result.output?.content;
			return { provider: "exa", text: typeof content === "string" ? content : content !== undefined ? formatJson(content) : "Exa research completed without textual output." };
		}
		if (result.status === "failed") throw new Error(`Exa research failed: ${result.error ?? "unknown error"}`);
		if (result.status === "canceled") throw new Error("Exa research was canceled.");
	}
	throw new Error(`Exa research did not finish within ${Math.round(request.settings.researchTimeoutMs / 1000)}s.`);
}
