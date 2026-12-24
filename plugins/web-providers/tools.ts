// The web tools built from the config: web_search, web_contents, web_answer and web_research, each routed to the
// provider its tool mapping names (Exa or Brave) when that provider supports the capability and its credential
// resolves. A tool whose mapping is missing or whose provider is unavailable is not offered.

import { arr, bool, num, obj, oneOf, opt, str, unknown } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { type Capability, type WebProvidersConfig, executionSettings, loadConfig } from "./config.ts";
import { braveAnswer, braveResearch, braveSearch } from "./lib/brave.ts";
import { exaAnswer, exaContents, exaResearch, exaSearch } from "./lib/exa.ts";
import { formatAnswerResponses, formatContentsResponse, formatSearchResponses, truncateAndSave, type AnswerOutcome, type SearchOutcome } from "./lib/format.ts";
import { formatErrorMessage } from "./lib/http.ts";
import { resolveConfigValue } from "./lib/values.ts";

export const MAX_QUERIES = 10;
export const DEFAULT_MAX_RESULTS = 5;

type ProviderInfo = { label: string; capabilities: readonly Capability[]; keyFor: (capability: Capability) => string };
const PROVIDERS: Record<string, ProviderInfo> = {
	exa: { label: "Exa", capabilities: ["search", "contents", "answer", "research"], keyFor: () => "api" },
	brave: { label: "Brave", capabilities: ["search", "answer", "research"], keyFor: (capability) => (capability === "search" ? "search" : "answers") },
};

export type ResolvedProvider = { id: string; label: string; key: string; baseUrl?: string };

/** The provider mapped to `capability`, when it is Exa or Brave, supports the capability and its credential resolves. */
export function resolveProvider(config: WebProvidersConfig, capability: Capability): ResolvedProvider | undefined {
	const id = config.tools[capability];
	if (id === undefined) return undefined;
	const info = PROVIDERS[id];
	if (info === undefined || !info.capabilities.includes(capability)) return undefined;
	const provider = config.providers[id];
	const reference = provider?.credentials?.[info.keyFor(capability)];
	if (reference === undefined) return undefined;
	try {
		if (resolveConfigValue(reference) === undefined) return undefined;
	} catch {
		return undefined;
	}
	return { id, label: info.label, key: reference, ...(provider?.baseUrl === undefined ? {} : { baseUrl: provider.baseUrl }) };
}

/** Why a tool is off: the mapping, the capability or the credential. */
function unavailableReason(config: WebProvidersConfig, capability: Capability): string {
	const id = config.tools[capability];
	if (id === undefined) return `no provider is mapped for ${capability} in ${"~/.pi/agent/web-providers.json"}`;
	const info = PROVIDERS[id];
	if (info === undefined) return `provider "${id}" is not carried by this plugin (Exa and Brave are)`;
	if (!info.capabilities.includes(capability)) return `provider "${id}" does not support ${capability}`;
	return `provider "${id}" has no usable ${info.keyFor(capability)} credential`;
}

function apiKey(config: WebProvidersConfig, provider: ResolvedProvider): string {
	const resolved = resolveConfigValue(provider.key);
	if (!resolved) throw new Error(`${provider.label} is missing an API key`);
	return resolved;
}

function clampResults(value: unknown): number {
	const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : DEFAULT_MAX_RESULTS;
	return Math.max(1, Math.min(20, n));
}

function textOut(text: string, details: Record<string, unknown>) {
	return { output: [{ type: "text" as const, text }], details: details as never };
}

// --- Option schemas ---

const ExaContentsOptions = obj({
	text: opt(unknown({ description: "Include text content: true or { maxCharacters, includeHtmlTags, verbosity }." })),
	highlights: opt(unknown({ description: "Include highlighted excerpts: true or { query, maxCharacters }." })),
	summary: opt(unknown({ description: "Include an AI summary: true or { query }." })),
	livecrawl: opt(oneOf("never", "fallback", "always", "auto", "preferred", { description: "Livecrawl mode." })),
	livecrawlTimeout: opt(num({ description: "Livecrawl timeout in milliseconds." })),
	maxAgeHours: opt(num({ description: "Maximum age of cached content in hours; 0 always fetches fresh." })),
	filterEmptyResults: opt(bool({ description: "Filter results with no contents." })),
	subpages: opt(num({ description: "Number of subpages per result." })),
	subpageTarget: opt(unknown({ description: "Text used to match returned subpages." })),
	extras: opt(unknown({ description: "Extra fields: { links, imageLinks }." })),
});

const ExaSearchOptions = obj({
	type: opt(oneOf("keyword", "neural", "auto", "hybrid", "fast", "instant", "deep-lite", "deep", "deep-reasoning", { description: "Exa search mode." })),
	category: opt(str({ description: "Filter by category (for example 'company', 'research paper')." })),
	includeDomains: opt(arr(str(), { description: "Restrict results to these domains." })),
	excludeDomains: opt(arr(str(), { description: "Exclude these domains." })),
	startCrawlDate: opt(str({ description: "ISO date for earliest crawl date." })),
	endCrawlDate: opt(str({ description: "ISO date for latest crawl date." })),
	startPublishedDate: opt(str({ description: "ISO date for earliest publish date." })),
	endPublishedDate: opt(str({ description: "ISO date for latest publish date." })),
	includeText: opt(arr(str(), { description: "Require result text to contain these terms." })),
	excludeText: opt(arr(str(), { description: "Require result text not to contain these terms." })),
	systemPrompt: opt(str({ description: "Extra Exa instructions for deep search." })),
	additionalQueries: opt(arr(str(), { description: "Alternative query formulations for deep search (max 5)." })),
	userLocation: opt(str({ description: "Two-letter ISO country code for the user location." })),
	contents: opt(ExaContentsOptions),
});

const braveCommon = {
	country: opt(str({ description: "Country code, for example 'US'." })),
	search_lang: opt(str({ description: "Content language, for example 'en'." })),
	ui_lang: opt(str({ description: "UI language, for example 'en-US'." })),
};
const safesearch = opt(oneOf("off", "moderate", "strict", { description: "Safe-search level." }));
const BraveCommon = obj(braveCommon);
const BraveWebOptions = obj({
	...braveCommon,
	freshness: opt(str({ description: "'pd' (24h), 'pw' (7d), 'pm' (31d), 'py' (year) or a date range." })),
	safesearch,
	spellcheck: opt(bool()),
	goggles: opt(str()),
	extra_snippets: opt(bool()),
	offset: opt(num()),
	enable_rich_callback: opt(bool()),
});
const BraveLlmContextOptions = obj({
	count: opt(num()),
	maximum_number_of_urls: opt(num()),
	maximum_number_of_tokens: opt(num()),
	maximum_number_of_snippets: opt(num()),
	maximum_number_of_tokens_per_url: opt(num()),
	maximum_number_of_snippets_per_url: opt(num()),
	context_threshold_mode: opt(str()),
	enable_local: opt(bool()),
	enable_source_metadata: opt(bool()),
	...braveCommon,
	freshness: opt(str()),
	safesearch,
	spellcheck: opt(bool()),
	goggles: opt(str()),
});
const BraveNewsOptions = obj({
	...braveCommon,
	freshness: opt(str()),
	safesearch,
	spellcheck: opt(bool()),
	goggles: opt(str()),
	extra_snippets: opt(bool()),
	offset: opt(num()),
	count: opt(num()),
});
const BraveVideosOptions = obj({ ...braveCommon, freshness: opt(str()), safesearch, spellcheck: opt(bool()), offset: opt(num()), count: opt(num()) });
const BraveImagesOptions = obj({ ...braveCommon, safesearch, spellcheck: opt(bool()), count: opt(num()) });
const BraveSearchOptions = obj({
	mode: opt(oneOf("web", "llm_context", "news", "videos", "images", { description: "Brave search mode (places is not carried)." })),
	common: opt(BraveCommon),
	web: opt(BraveWebOptions),
	llmContext: opt(BraveLlmContextOptions),
	news: opt(BraveNewsOptions),
	videos: opt(BraveVideosOptions),
	images: opt(BraveImagesOptions),
});
const BraveAnswerOptions = obj({
	model: opt(oneOf("brave", "brave-pro", { description: "Brave Answers model." })),
	country: opt(str()),
	language: opt(str()),
	safesearch,
	enable_citations: opt(bool()),
	enable_entities: opt(bool()),
	max_completion_tokens: opt(num()),
});
const BraveResearchOptions = obj({
	model: opt(oneOf("brave", "brave-pro")),
	country: opt(str()),
	language: opt(str()),
	safesearch,
	enable_entities: opt(bool()),
	max_completion_tokens: opt(num()),
	research_allow_thinking: opt(bool()),
	research_maximum_number_of_tokens_per_query: opt(num()),
	research_maximum_number_of_queries: opt(num()),
	research_maximum_number_of_iterations: opt(num()),
	research_maximum_number_of_seconds: opt(num()),
	research_maximum_number_of_results_per_query: opt(num()),
});

function optionsSchema(providerId: string, capability: Capability) {
	if (providerId === "exa") return capability === "search" ? ExaSearchOptions : undefined;
	if (providerId === "brave") {
		if (capability === "search") return BraveSearchOptions;
		if (capability === "answer") return BraveAnswerOptions;
		if (capability === "research") return BraveResearchOptions;
	}
	return undefined;
}

const SEARCH_GUIDELINES: Record<string, string[]> = {
	exa: [
		"Use Exa's neural/auto search modes for semantic source discovery; use keyword mode when exact terms, names, or identifiers matter.",
		"Set includeDomains or excludeDomains when the task names preferred sources or needs noisy domains filtered out.",
		"Request contents.text, contents.highlights, or contents.summary only when snippets are insufficient.",
	],
	brave: [
		"Use Brave news mode for recent journalism, videos for clips, images for visual references, and llm_context for extracted source context.",
		"Prefer web_contents or web_search plus web_contents when source selection matters.",
	],
};

/** The prompt section text for the tools this config offers. */
export function guidelinesText(config: WebProvidersConfig): string | undefined {
	const lines: string[] = [];
	const search = resolveProvider(config, "search");
	if (search !== undefined) {
		lines.push("Web access:", `web_search runs up to ${MAX_QUERIES} queries per call through ${search.label}; batch related queries when grouped comparison matters.`, ...(SEARCH_GUIDELINES[search.id] ?? []));
	}
	if (resolveProvider(config, "contents") !== undefined) lines.push("web_contents reads and extracts the main contents of one or more web pages.");
	const answer = resolveProvider(config, "answer");
	if (answer !== undefined) {
		lines.push(`web_answer (${answer.label}) answers up to ${MAX_QUERIES} simple factual questions with web-grounded evidence; use web_search plus web_contents when source selection matters.`);
	}
	const research = resolveProvider(config, "research");
	if (research !== undefined) lines.push(`web_research (${research.label}) runs a long-running research brief and returns the report when it finishes; expect it to take minutes.`);
	return lines.length === 0 ? undefined : lines.join("\n");
}

function buildSearchTool(provider: ResolvedProvider) {
	const options = optionsSchema(provider.id, "search");
	return defineTool({
		name: "web_search",
		direct: true,
		description: `Find likely sources on the public web for up to ${MAX_QUERIES} queries in a single call and return titles, URLs, and snippets grouped by query (provider: ${provider.label}). Output is truncated to 2000 lines or 50 KB when needed.`,
		parameters: obj({
			queries: arr(str(), { description: `One or more search queries to run in one call (max ${MAX_QUERIES}).` }),
			maxResults: opt(num({ description: `Maximum number of results per query (default ${DEFAULT_MAX_RESULTS}).` })),
			...(options === undefined ? {} : { options: opt(options) }),
		}),
		execute: async (args, _api, context) => {
			const config = loadConfig();
			const active = resolveProvider(config, "search");
			if (active === undefined) return textOut(`web_search is off: ${unavailableReason(config, "search")}.`, { ok: false });
			const queries = (Array.isArray(args.queries) ? args.queries : []).map(String).slice(0, MAX_QUERIES);
			if (queries.length === 0) return textOut("web_search requires at least one query.", { ok: false });
			const maxResults = clampResults(args.maxResults);
			const settings = executionSettings(config, config.providers[active.id]);
			const key = apiKey(config, active);
			const defaults = config.providers[active.id]?.options?.search ?? {};
			const options = (args.options ?? undefined) as Record<string, unknown> | undefined;
			const outcomes: SearchOutcome[] = await Promise.all(
				queries.map(async (query) => {
					try {
						const response =
							active.id === "exa"
								? await exaSearch(query, maxResults, { type: "auto", contents: { text: true }, ...defaults }, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal })
								: await braveSearch(query, maxResults, defaults, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal });
						return { query, response };
					} catch (error) {
						return { query, error: formatErrorMessage(error) };
					}
				}),
			);
			const failed = outcomes.filter((o) => o.error !== undefined).length;
			const text = truncateAndSave(formatSearchResponses(outcomes), "search");
			return textOut(text, { ok: failed < outcomes.length, provider: active.id, queryCount: outcomes.length, failedQueryCount: failed });
		},
	});
}

function buildContentsTool(provider: ResolvedProvider) {
	return defineTool({
		name: "web_contents",
		direct: true,
		description: `Read and extract the main contents of one or more web pages (provider: ${provider.label}). Batch related pages together, or use separate sibling calls when each page can be acted on independently.`,
		parameters: obj({
			urls: arr(str(), { description: "One or more URLs to extract." }),
		}),
		execute: async (args, _api, context) => {
			const config = loadConfig();
			const active = resolveProvider(config, "contents");
			if (active === undefined) return textOut(`web_contents is off: ${unavailableReason(config, "contents")}.`, { ok: false });
			const urls = (Array.isArray(args.urls) ? args.urls : []).map(String);
			if (urls.length === 0) return textOut("web_contents requires at least one URL.", { ok: false });
			const settings = executionSettings(config, config.providers[active.id]);
			try {
				const key = apiKey(config, active);
				const response = await exaContents(urls, config.providers[active.id]?.options?.contents, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal });
				const text = truncateAndSave(formatContentsResponse(response), "contents");
				return textOut(text, { ok: true, provider: active.id, urlCount: urls.length });
			} catch (error) {
				return textOut(`web_contents failed: ${formatErrorMessage(error)}`, { ok: false, provider: active.id });
			}
		},
	});
}

function buildAnswerTool(provider: ResolvedProvider) {
	const options = optionsSchema(provider.id, "answer");
	return defineTool({
		name: "web_answer",
		direct: true,
		description: `Answer one or more simple factual questions using web-grounded evidence (up to ${MAX_QUERIES} per call; provider: ${provider.label}). Prefer web_search plus web_contents when source selection matters, and web_research for multi-step investigations.`,
		parameters: obj({
			queries: arr(str(), { description: `One or more simple factual questions to answer in one call (max ${MAX_QUERIES}).` }),
			...(options === undefined ? {} : { options: opt(options) }),
		}),
		execute: async (args, _api, context) => {
			const config = loadConfig();
			const active = resolveProvider(config, "answer");
			if (active === undefined) return textOut(`web_answer is off: ${unavailableReason(config, "answer")}.`, { ok: false });
			const queries = (Array.isArray(args.queries) ? args.queries : []).map(String).slice(0, MAX_QUERIES);
			if (queries.length === 0) return textOut("web_answer requires at least one question.", { ok: false });
			const settings = executionSettings(config, config.providers[active.id]);
			const key = apiKey(config, active);
			const defaults = config.providers[active.id]?.options?.answer ?? {};
			const options = (args.options ?? undefined) as Record<string, unknown> | undefined;
			const outcomes: AnswerOutcome[] = await Promise.all(
				queries.map(async (query) => {
					try {
						const response =
							active.id === "exa"
								? await exaAnswer(query, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal })
								: await braveAnswer(query, defaults, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal });
						return { query, response };
					} catch (error) {
						return { query, error: formatErrorMessage(error) };
					}
				}),
			);
			const failed = outcomes.filter((o) => o.error !== undefined).length;
			const text = truncateAndSave(formatAnswerResponses(outcomes), "answer");
			return textOut(text, { ok: failed < outcomes.length, provider: active.id, queryCount: outcomes.length, failedQueryCount: failed });
		},
	});
}

function buildResearchTool(provider: ResolvedProvider) {
	const options = optionsSchema(provider.id, "research");
	return defineTool({
		name: "web_research",
		direct: true,
		description: `Run a long-running web research job for a research brief or question and return the final report when it finishes (provider: ${provider.label}). This call waits for the report, which can take minutes; pass only input unless the user explicitly requests provider options.`,
		parameters: obj({
			input: str({ description: "Research brief or question." }),
			...(options === undefined ? {} : { options: opt(options) }),
		}),
		execute: async (args, _api, context) => {
			const config = loadConfig();
			const active = resolveProvider(config, "research");
			if (active === undefined) return textOut(`web_research is off: ${unavailableReason(config, "research")}.`, { ok: false });
			const input = typeof args.input === "string" ? args.input.trim() : "";
			if (input === "") return textOut("web_research requires an input research brief.", { ok: false });
			const settings = executionSettings(config, config.providers[active.id]);
			const key = apiKey(config, active);
			const defaults = config.providers[active.id]?.options?.research ?? {};
			const options = (args.options ?? undefined) as Record<string, unknown> | undefined;
			try {
				const response =
					active.id === "exa"
						? await exaResearch(input, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal })
						: await braveResearch(input, defaults, options, { baseUrl: active.baseUrl, apiKey: key, settings, signal: context.abortSignal });
				const text = truncateAndSave(response.text, "research");
				return textOut(text, { ok: true, provider: active.id });
			} catch (error) {
				return textOut(`web_research failed: ${formatErrorMessage(error)}`, { ok: false, provider: active.id });
			}
		},
	});
}

/** The tools the config offers, in the upstream order: search, contents, answer, research. */
export function webTools(config: WebProvidersConfig) {
	const tools = [];
	const search = resolveProvider(config, "search");
	if (search !== undefined) tools.push(buildSearchTool(search));
	const contents = resolveProvider(config, "contents");
	if (contents !== undefined) tools.push(buildContentsTool(contents));
	const answer = resolveProvider(config, "answer");
	if (answer !== undefined) tools.push(buildAnswerTool(answer));
	const research = resolveProvider(config, "research");
	if (research !== undefined) tools.push(buildResearchTool(research));
	return tools;
}
