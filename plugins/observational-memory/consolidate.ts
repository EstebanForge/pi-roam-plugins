// The background memory task and shared consolidation helpers: after a run answers, the observer drains unobserved
// source chunks since its coverage and records observations; when enough observed tokens gathered since the last
// reflection, the reflector distills durable reflections up to observationCoverage; when a reflection succeeded and
// the observation pool is over its cap, the dropper marks the safest observations dropped.
//
// Entry ids are numbers. Coverage is the id of the last entry a stage read; a stage only advances it after a model
// reply parsed, and only when the ledger's coverage is still the one it read (a concurrent task that ran meanwhile wins).

import type { Context } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, type InputAuthor, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type {
	Agent,
	Api,
	ConversationId,
	Cursor,
	EntryId,
	EntryQuery,
	EntryRecord,
	Harness,
	Message,
	Model,
	Models,
	Page,
	TaskId,
	TaskRuntime,
	TextContent,
	ToolResultMessage,
	Tx,
	Usage,
} from "@earendil-works/pi-roam/v1/worker";
import { defineTask, recordUsage } from "@earendil-works/pi-roam/v1/worker";
import type { ObservationalSettings } from "./config.ts";
import {
	adoptLegacyIntoDraft,
	clearLedgerPhaseError,
	type ErrorPhase,
	emptyLedger,
	epochActiveObservations,
	epochReflections,
	estimateStringTokens,
	type Ledger,
	LedgerDoc,
	LegacyLedgerDoc,
	maxDropCount,
	newMemoryId,
	normalizeObservation,
	normalizeReflection,
	observationLine,
	observationLineTokens,
	observationPoolTokens,
	readLedger,
	reflectionLine,
	setLedgerPhaseError,
} from "./ledger.ts";
import { observationalPlugin } from "./plugin.ts";
import { DROPPER_SYSTEM, OBSERVER_SYSTEM, REFLECTOR_SYSTEM } from "./prompts.ts";

/** The task's input: the config it runs with (JSON, so it survives a restart and a resumed task has it). */
export type MemoryInput = {
	observeAfterTokens: number;
	reflectAfterTokens: number;
	observationsPoolMaxTokens: number;
	observationsPoolTargetTokens: number;
	agentMaxTokens: number;
	model?: { provider: string; id: string };
	/** When true (manual Run now), bypasses observe/reflect token thresholds and failure backoff. */
	force?: boolean;
};

/** The task's checkpoint: the stage to run next, observer chunks drained so far, and whether reflection ran this cycle. */
export type ConsolidateState =
	| { phase: "observer"; chunksObserved: number; reflected: boolean }
	| { phase: "reflector"; chunksObserved: number; reflected: boolean }
	| { phase: "dropper"; chunksObserved: number; reflected: boolean };

/**
 * Source entry kinds the memory agents read: the harness's input entry (a person's typed message, a subagent's report,
 * another session's agent message), Durable's own continuation, assistant messages, tool results, a person's
 * answer to a question the agent asked, and handoff resets (`pi.reset`).
 */
const SOURCE_KINDS = new Set([INPUT_ENTRY, "pi.user", "pi.assistant", "pi.tool-result", "pi.things.reply", "pi.reset"]);

/** Whether the memory agents read `entry`: a source kind, or a drawn input a person sent (a widget's send). */
export function isSourceEntry(entry: { kind: string; data?: unknown }): boolean {
	return SOURCE_KINDS.has(entry.kind) || inputAuthor(entry)?.kind === "person";
}

/** Most tokens of source text one observer call gets; a longer backlog is read in chunks, oldest first. */
export const OBSERVER_CHUNK_MAX_TOKENS = 60_000;

/** Floor when halving the observer chunk budget after `stopReason: "length"`. */
export const OBSERVER_MIN_CHUNK_MAX_TOKENS = 4_000;

/** Cap per tool result sent to the observer (matches Pi Roam's default compaction truncation). */
export const OBSERVER_TOOL_RESULT_MAX_CHARS = 2_000;

/** Maximum observer chunks drained in a single background consolidation task so one task never loops unboundedly. */
export const MAX_OBSERVER_CHUNKS_PER_RUN = 6;

/** Maximum catch-up observer chunks run inside `beforeCompact` before delegating to default compaction. */
export const MAX_CATCH_UP_CHUNKS = 4;

/** Default wall-clock deadline for `catchUpObserver` inside `beforeCompact` so compaction never stalls indefinitely. */
export const CATCH_UP_TIMEOUT_MS = 45_000;

/** Base and cap for exponential backoff after repeated observer failures at the same coverage point. */
export const OBSERVER_BACKOFF_BASE_MS = 30_000;
export const OBSERVER_BACKOFF_MAX_MS = 30 * 60_000;

const DEFAULT_RETRY_DELAYS_MS = [500, 1_500] as const;

const ENTRIES_PAGE_SIZE = 100;

/** Exponential backoff duration (ms) for the nth consecutive observer failure at the same coverage. */
export function observerBackoffDelayMs(attempts: number): number {
	return Math.min(OBSERVER_BACKOFF_MAX_MS, OBSERVER_BACKOFF_BASE_MS * 2 ** Math.min(Math.max(0, attempts - 1), 6));
}

/** Whether background observation at `ledger.observationCoverage` is still inside its failure backoff window. */
export function isObserverBackedOff(ledger: Readonly<Ledger>, now: number): boolean {
	const failure = ledger.observerFailure;
	if (!failure || failure.coverage !== ledger.observationCoverage) return false;
	return now - failure.lastAttemptAt < observerBackoffDelayMs(failure.attempts);
}

/** Chunk token cap for the next observer attempt, narrowed after a `length` stop at the same coverage. */
export function effectiveObserverChunkMaxTokens(ledger: Readonly<Ledger>): number {
	const failure = ledger.observerFailure;
	if (failure && failure.coverage === ledger.observationCoverage && failure.nextChunkMaxTokens !== undefined) {
		return failure.nextChunkMaxTokens;
	}
	return OBSERVER_CHUNK_MAX_TOKENS;
}

/** Local time as the memory agents write timestamps: `YYYY-MM-DD HH:MM`. */
export function localTimestamp(ms: number = Date.now()): string {
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Whether entry `id` is after `coverage` (entry ids are numbers, 0 is "none"). */
export function afterCoverage(id: number, coverage: number): boolean {
	return id > coverage;
}

function messageText(message: Message): string {
	if (message.role === "user") {
		const content = message.content;
		if (typeof content === "string") return content;
		return content
			.filter((item): item is TextContent => item.type === "text")
			.map((item) => item.text)
			.join("\n");
	}
	if (message.role === "assistant") {
		const parts: string[] = [];
		for (const block of message.content) {
			if (block.type === "text") parts.push(block.text);
			else if (block.type === "toolCall") parts.push(`[${block.name}(${JSON.stringify(block.arguments ?? {})})]`);
		}
		return parts.join("\n");
	}
	const content = (message as ToolResultMessage).content;
	return content
		.filter((item): item is TextContent => item.type === "text")
		.map((item) => item.text)
		.join("\n");
}

function roleLine(
	message: Message,
	author?: InputAuthor,
	options?: { kind?: string; maxToolResultChars?: number },
): string | undefined {
	if (message.role === "toolResult" && (message as ToolResultMessage).toolName === "recall_observations") {
		return undefined;
	}
	const time = localTimestamp(message.timestamp);
	let text = messageText(message).trim();
	if (text === "") return undefined;
	if (message.role === "user") {
		if (options?.kind === "pi.reset") return `[Handoff @ ${time}]: ${text}`;
		// Only a person's input is a user assertion; an agent, subagent or plugin input keeps its sender in the label.
		const label =
			author === undefined || author.kind === "person" ? "User" : `Input from ${author.kind} ${author.name}`;
		return `[${label} @ ${time}]: ${text}`;
	}
	if (message.role === "assistant") return `[Assistant @ ${time}]: ${text}`;
	if (options?.maxToolResultChars !== undefined && text.length > options.maxToolResultChars) {
		text = `${text.slice(0, options.maxToolResultChars)}… [truncated]`;
	}
	return `[Tool result for ${(message as ToolResultMessage).toolName} @ ${time}]: ${text}`;
}

/** One source entry as the observer reads it: its source id label, then its messages. */
export function serializeEntry(
	entry: { id: number; kind?: string; model?: readonly Message[]; author?: InputAuthor },
	options?: { maxToolResultChars?: number; maxEntryChars?: number },
): string {
	const lines = (entry.model ?? [])
		.map((message) =>
			roleLine(message, entry.author, { kind: entry.kind, maxToolResultChars: options?.maxToolResultChars }),
		)
		.filter((line): line is string => line !== undefined);
	if (lines.length === 0) return "";
	const body = `[Source entry id: ${entry.id}]\n${lines.join("\n\n")}`;
	if (options?.maxEntryChars !== undefined && body.length > options.maxEntryChars) {
		return `${body.slice(0, options.maxEntryChars)}… [truncated]`;
	}
	return body;
}

/** Whether `entry` is a source entry with non-empty renderable text for the observer. */
export function hasRenderableSourceContent(entry: {
	id: number;
	kind: string;
	data?: unknown;
	model?: readonly Message[];
}): boolean {
	if (!isSourceEntry(entry)) return false;
	return (
		serializeEntry(
			{ id: entry.id, kind: entry.kind, model: entry.model, author: inputAuthor(entry) },
			{ maxToolResultChars: OBSERVER_TOOL_RESULT_MAX_CHARS },
		) !== ""
	);
}

/** Highest entry id among `entries` that is a source entry with renderable content (0 when none). */
export function newestRenderableSourceId(
	entries: readonly { id: number; kind: string; data?: unknown; model?: readonly Message[] }[],
): number {
	let max = 0;
	for (const entry of entries) {
		if (entry.id > max && hasRenderableSourceContent(entry)) max = entry.id;
	}
	return max;
}

/** Highest `pi.reset` entry id among `entries` (0 when none). */
export function latestResetEntryId(entries: readonly { id: number; kind: string }[]): number {
	let max = 0;
	for (const entry of entries) {
		if (entry.kind === "pi.reset" && entry.id > max) max = entry.id;
	}
	return max;
}

/** Extracts the first JSON object from a model reply (it may wrap it in prose or a code fence). */
export function parseJsonObject(text: string | undefined): Record<string, unknown> | undefined {
	if (text === undefined) return undefined;
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start === -1 || end <= start) return undefined;
	try {
		const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
		return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
	} catch {
		return undefined;
	}
}

export type EntriesReader = {
	entries(
		query: Omit<EntryQuery, "conversationId">,
		limit: number,
		cursor: Cursor | undefined,
		context: Context,
	): Promise<Page<EntryRecord, Cursor>>;
};

export type SerializedSourceEntry = {
	id: number;
	text: string;
	tokens: number;
	truncated: boolean;
};

/** UTF-8 bytes of `text` (providers with a flattened-prompt cap count bytes, not tokens). */
function byteLength(text: string): number {
	return Buffer.byteLength(text, "utf8");
}

/** Longest prefix of `text` within `maxBytes` UTF-8 bytes, never splitting a surrogate pair. */
function prefixByBytes(text: string, maxBytes: number): string {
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

/** Appended to a single source entry cut to fit the observer's chunk budget. */
const OBSERVER_TRUNCATION_MARKER = "\n… [truncated to fit the observer budget]";

/**
 * Reads renderable source entries from immutable conversation history after `afterCoverage` (and at most `maxEntryId`
 * when given), capped to `maxTokens` and, when the provider declared one, to `maxBytes` of serialized text. Splits
 * chunks cleanly at `pi.reset` boundaries so pre-handoff and post-handoff entries never mix in the same observation, and
 * always progresses past a single oversized entry by truncating its head.
 */
export async function sourceEntriesInRange(
	reader: EntriesReader,
	options: { afterCoverage: number; maxEntryId?: number; maxTokens: number; maxBytes?: number },
	context: Context,
): Promise<{ entries: SerializedSourceEntry[]; totalTokens: number; hasMore: boolean; latestResetId: number }> {
	const { afterCoverage: coverage, maxEntryId, maxTokens, maxBytes } = options;
	if (maxEntryId !== undefined && maxEntryId <= coverage) {
		return { entries: [], totalTokens: 0, hasMore: false, latestResetId: 0 };
	}
	const entries: SerializedSourceEntry[] = [];
	let totalTokens = 0;
	let totalBytes = 0;
	let hasMore = false;
	let latestResetId = 0;
	let cursor: Cursor | undefined;
	const minEntryId = (coverage + 1) as EntryId;
	const query: Omit<EntryQuery, "conversationId"> = {
		minEntryId,
		...(maxEntryId === undefined ? {} : { maxEntryId: maxEntryId as EntryId }),
		order: "ascending",
	};

	outer: do {
		const page = await reader.entries(query, ENTRIES_PAGE_SIZE, cursor, context);
		for (let i = 0; i < page.items.length; i++) {
			const entry = page.items[i]!;
			if (!afterCoverage(entry.id, coverage)) continue;
			if (maxEntryId !== undefined && entry.id > maxEntryId) break outer;
			if (entry.kind === "pi.reset") {
				if (entries.length > 0) {
					// End the pre-reset chunk before the reset so observations never straddle a handoff boundary.
					hasMore = true;
					break outer;
				}
				if (entry.id > latestResetId) latestResetId = entry.id;
			}
			if (!isSourceEntry(entry)) continue;
			let text = serializeEntry(
				{ id: entry.id, kind: entry.kind, model: entry.model, author: inputAuthor(entry) },
				{ maxToolResultChars: OBSERVER_TOOL_RESULT_MAX_CHARS },
			);
			if (text === "") continue;
			let tokens = estimateStringTokens(text);
			let truncated = false;
			// Each entry after the first costs two more bytes of the "\n\n" join in the prompt.
			const separatorBytes = entries.length > 0 ? 2 : 0;
			if (totalTokens + tokens > maxTokens || (maxBytes !== undefined && totalBytes + separatorBytes + byteLength(text) > maxBytes)) {
				if (entries.length > 0) {
					hasMore = true;
					break outer;
				}
				// First entry alone exceeds the chunk budget: keep its head so one huge entry cannot stall coverage.
				// The token cap counts characters (4 chars per token); the byte cap counts UTF-8 bytes. Apply the
				// character cap first, then the byte cap, reserving room for the marker itself.
				let capped = text.length > maxTokens * 4 ? text.slice(0, maxTokens * 4) : text;
				if (maxBytes !== undefined) {
					const markerBytes = byteLength(OBSERVER_TRUNCATION_MARKER);
					const keepBytes = Math.max(0, maxBytes - markerBytes);
					if (byteLength(capped) > keepBytes) capped = prefixByBytes(capped, keepBytes);
				}
				text = `${capped}${OBSERVER_TRUNCATION_MARKER}`;
				tokens = estimateStringTokens(text);
				truncated = true;
			}
			entries.push({ id: entry.id, text, tokens, truncated });
			totalTokens += tokens;
			totalBytes += separatorBytes + byteLength(text);
			if (truncated) {
				hasMore = i + 1 < page.items.length || page.next !== undefined;
				break outer;
			}
		}
		cursor = page.next;
	} while (cursor !== undefined);

	return { entries, totalTokens, hasMore, latestResetId };
}

/** Counts estimated tokens of renderable source entries in `(afterCoverage, maxEntryId]`, stopping early at `stopAt`. */
export async function pendingSourceTokens(
	reader: EntriesReader,
	options: { afterCoverage: number; maxEntryId?: number; stopAt?: number },
	context: Context,
): Promise<number> {
	const { afterCoverage: coverage, maxEntryId, stopAt } = options;
	if (maxEntryId !== undefined && maxEntryId <= coverage) return 0;
	let total = 0;
	let cursor: Cursor | undefined;
	const query: Omit<EntryQuery, "conversationId"> = {
		minEntryId: (coverage + 1) as EntryId,
		...(maxEntryId === undefined ? {} : { maxEntryId: maxEntryId as EntryId }),
		order: "ascending",
	};

	do {
		const page = await reader.entries(query, ENTRIES_PAGE_SIZE, cursor, context);
		for (const entry of page.items) {
			if (!isSourceEntry(entry)) continue;
			if (!afterCoverage(entry.id, coverage)) continue;
			if (maxEntryId !== undefined && entry.id > maxEntryId) return total;
			const text = serializeEntry(
				{ id: entry.id, kind: entry.kind, model: entry.model, author: inputAuthor(entry) },
				{ maxToolResultChars: OBSERVER_TOOL_RESULT_MAX_CHARS },
			);
			if (text === "") continue;
			total += estimateStringTokens(text);
			if (stopAt !== undefined && total >= stopAt) return total;
		}
		cursor = page.next;
	} while (cursor !== undefined);

	return total;
}

type AskResult =
	| { ok: true; text: string; usage: Usage; modelKey: string }
	| { ok: false; error: string; stopReason?: string; usage?: Usage; modelKey?: string };

const TRANSIENT_ERROR_PATTERN =
	/\b(429|500|502|503|504|529)\b|rate.?limit|too many requests|overloaded|temporarily unavailable|timeout|timed out|econnreset|etimedout|fetch failed|socket hang up/i;

function isTransientError(message: string): boolean {
	return TRANSIENT_ERROR_PATTERN.test(message);
}

function createAbortError(signal?: AbortSignal): Error {
	if (signal?.reason instanceof Error) return signal.reason;
	const error = new Error("Aborted");
	error.name = "AbortError";
	return error;
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
	if (ms <= 0) return signal?.aborted ? Promise.reject(createAbortError(signal)) : Promise.resolve();
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(createAbortError(signal));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(createAbortError(signal));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/**
 * The flattened-prompt byte cap a provider declared on its model (`compat.promptBudgetBytes`, set by ACP providers):
 * a longer prompt is clipped silently on the text-only path, so the memory agents size their chunks to fit it.
 */
export function modelPromptBudgetBytes(model: Model<Api> | undefined): number | undefined {
	const compat = (model as { readonly compat?: { readonly promptBudgetBytes?: unknown } } | undefined)?.compat;
	const value = compat?.promptBudgetBytes;
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * The model the memory agents call: the configured one, else the session's; a configured model that is gone falls back
 * to the session's model.
 */
function resolveMemoryModel(
	models: Models,
	agent: Agent,
	input: MemoryInput,
	report?: (error: unknown) => void,
): { model?: Model<Api>; error?: string; fellBackFrom?: { provider: string; id: string } } {
	let model = input.model ? models.getModel(input.model.provider, input.model.id) : undefined;
	let fellBackFrom: { provider: string; id: string } | undefined;
	if (input.model && model === undefined && agent.model !== undefined) {
		const fallback = models.getModel(agent.model.provider, agent.model.modelId);
		if (fallback !== undefined) {
			fellBackFrom = { provider: input.model.provider, id: input.model.id };
			model = fallback;
			report?.(
				new Error(
					`observational-memory: configured model ${input.model.provider}/${input.model.id} not found; falling back to ${fallback.provider}/${fallback.id}`,
				),
			);
		}
	}
	if (!input.model && agent.model !== undefined) {
		model = models.getModel(agent.model.provider, agent.model.modelId);
	}
	if (model === undefined) {
		const ref = input.model ? { provider: input.model.provider, modelId: input.model.id } : agent.model;
		if (ref === undefined) return { error: "no model configured for conversation" };
		return { error: `model not found: ${ref.provider}/${ref.modelId}` };
	}
	return { model, ...(fellBackFrom === undefined ? {} : { fellBackFrom }) };
}

async function askModel(params: {
	models: Models;
	agent: Agent;
	input: MemoryInput;
	system: string;
	user: string;
	now: number;
	signal?: AbortSignal;
	report?: (error: unknown) => void;
	retryDelaysMs?: readonly number[];
	/** The model already resolved for this call (the observer needs it to size its chunk). */
	model?: Model<Api>;
}): Promise<AskResult> {
	const { models, agent, input, system, user, now, signal, report, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS } = params;
	if (signal?.aborted) throw createAbortError(signal);

	let model = params.model;
	if (model === undefined) {
		const resolved = resolveMemoryModel(models, agent, input, report);
		if (resolved.model === undefined) return { ok: false, error: resolved.error ?? "no model configured for conversation" };
		model = resolved.model;
	}

	const modelKey = `${model.provider}/${model.id}`;
	const maxTokens = Math.min(input.agentMaxTokens, model.maxTokens > 0 ? model.maxTokens : input.agentMaxTokens);

	for (let attempt = 0; ; attempt++) {
		try {
			const message = await models.completeSimple(
				model,
				{
					systemPrompt: system,
					messages: [{ role: "user", content: [{ type: "text", text: user }], timestamp: now }],
				},
				{ maxTokens, cacheRetention: "none", ...(signal === undefined ? {} : { signal }) },
			);
			if (signal?.aborted || message.stopReason === "aborted") {
				throw createAbortError(signal);
			}
			if (message.stopReason !== "stop") {
				const detail = message.errorMessage?.trim();
				const error = detail ? detail : `model stopped with ${message.stopReason}`;
				if (message.stopReason === "error" && isTransientError(error) && attempt < retryDelaysMs.length) {
					await sleepAbortable(retryDelaysMs[attempt]!, signal);
					continue;
				}
				return {
					ok: false,
					error,
					stopReason: message.stopReason,
					usage: message.usage,
					modelKey,
				};
			}
			const text = message.content
				.filter((block): block is TextContent => block.type === "text")
				.map((block) => block.text)
				.join("\n");
			return { ok: true, text, usage: message.usage, modelKey };
		} catch (error) {
			if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
			const detail = error instanceof Error ? error.message : String(error);
			if (isTransientError(detail) && attempt < retryDelaysMs.length) {
				await sleepAbortable(retryDelaysMs[attempt]!, signal);
				continue;
			}
			return { ok: false, error: detail, modelKey };
		}
	}
}

function coverageTier(supportCount: Map<string, number>, id: string): string {
	const count = supportCount.get(id) ?? 0;
	return count === 0 ? "none" : count === 1 ? "partial" : "strong";
}

function supportCounts(ledger: Readonly<Ledger>, resetEntryId: number): Map<string, number> {
	const counts = new Map<string, number>();
	for (const reflection of epochReflections(ledger, resetEntryId)) {
		for (const id of reflection.supportingObservationIds) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return counts;
}

function observerPrompt(
	ledger: Readonly<Ledger>,
	entries: readonly SerializedSourceEntry[],
	now: number,
	resetEntryId: number,
): string {
	const reflections = epochReflections(ledger, resetEntryId);
	const active = epochActiveObservations(ledger, resetEntryId);
	const chunk = entries.map((entry) => entry.text).join("\n\n");
	return [
		`Current local time: ${localTimestamp(now)}`,
		`## Current reflections\n${reflections.length === 0 ? "(none yet)" : reflections.map(reflectionLine).join("\n")}`,
		`## Current observations\n${active.length === 0 ? "(none yet)" : active.map(observationLine).join("\n")}`,
		`## New conversation chunk\n${chunk}`,
	].join("\n\n");
}

/** Bytes the flattened text-only prompt wraps around the observer prompt: `System:\n<system>\n\nUser:\n` plus margin. */
function observerWrapperBytes(system: string): number {
	return byteLength(`System:\n${system}\n\nUser:\n`) + 256;
}

const RELEVANCE_RANK: Readonly<Record<string, number>> = { critical: 4, high: 3, medium: 2, low: 1 };

/**
 * The reflector/dropper prompt, trimmed to the model's declared prompt byte budget when it has one (ACP providers
 * clip a longer prompt silently). The reflector keeps the most relevant observations (the ones the dropper would
 * drop last); the dropper keeps the oldest (the ones it is meant to drop). Omitted counts are noted, and reflections
 * are trimmed only after the observations.
 */
function memoryPrompt(params: {
	system: string;
	header: string[];
	reflections: string[];
	observations: readonly { readonly line: string; readonly relevance: string }[];
	observationsTitle?: string;
	keep?: "relevance" | "oldest";
	budgetBytes: number | undefined;
}): string {
	const {
		system,
		header,
		reflections,
		observations,
		observationsTitle = "Current observations",
		keep = "relevance",
		budgetBytes,
	} = params;
	const order = observations.map((_, index) => index);
	const keepOrder =
		keep === "oldest"
			? order
			: [...order].sort(
					(a, b) =>
						(RELEVANCE_RANK[observations[b]!.relevance] ?? 0) - (RELEVANCE_RANK[observations[a]!.relevance] ?? 0) || b - a,
				);
	const build = (keptObservations: number, keptReflections: number): string => {
		const chosen = new Set(keepOrder.slice(0, keptObservations));
		const shownObservations = observations
			.filter((_, index) => chosen.has(index))
			.map((observation) => observation.line);
		const omittedObservations = observations.length - shownObservations.length;
		const observationsNote =
			omittedObservations > 0
				? `\n… [${omittedObservations} observations omitted to fit the model's prompt budget]`
				: "";
		const shownReflections = reflections.slice(0, keptReflections);
		const omittedReflections = reflections.length - shownReflections.length;
		const reflectionsNote =
			omittedReflections > 0
				? `\n… [${omittedReflections} older reflections omitted to fit the model's prompt budget]`
				: "";
		const reflectionText =
			reflections.length === 0 ? "(none yet)" : `${shownReflections.join("\n")}${reflectionsNote}`;
		return [
			...header,
			`## Current reflections\n${reflectionText}`,
			`## ${observationsTitle}\n${shownObservations.join("\n")}${observationsNote}`,
		].join("\n\n");
	};
	if (budgetBytes === undefined) return build(observations.length, reflections.length);
	const wrapper = observerWrapperBytes(system);
	let keptObservations = observations.length;
	let keptReflections = reflections.length;
	let prompt = build(keptObservations, keptReflections);
	while (wrapper + byteLength(prompt) > budgetBytes) {
		if (keptObservations > 1) keptObservations = Math.max(1, Math.floor(keptObservations * 0.75));
		else if (keptReflections > 1) keptReflections = Math.max(1, Math.floor(keptReflections * 0.75));
		else break;
		prompt = build(keptObservations, keptReflections);
	}
	return prompt;
}

/**
 * Reads one observer chunk and its prompt, sized so the flattened text-only prompt fits the provider's declared byte
 * budget (ACP providers clip a longer prompt silently). Returns the entries actually sent so coverage matches what the
 * observer read.
 */
async function readObserverChunk(params: {
	reader: EntriesReader;
	ledger: Readonly<Ledger>;
	model: Model<Api> | undefined;
	maxEntryId?: number;
	maxTokens: number;
	now: number;
	context: Context;
}): Promise<{
	entries: SerializedSourceEntry[];
	totalTokens: number;
	hasMore: boolean;
	latestResetId: number;
	prompt: string;
}> {
	const { reader, ledger, model, maxEntryId, maxTokens, now, context } = params;
	const budget = modelPromptBudgetBytes(model);
	const wrapperBytes = budget === undefined ? 0 : observerWrapperBytes(OBSERVER_SYSTEM);
	const baseResetId = ledger.resetEntryId ?? 0;
	// Keep at least half of the model's budget for the conversation chunk: a full observations pool must never starve
	// the prompt down to a truncation marker (the model would then record nothing and coverage would still advance).
	let promptLedger: Readonly<Ledger> = ledger;
	let maxBytes: number | undefined;
	let overhead = 0;
	if (budget !== undefined) {
		const available = Math.max(0, budget - wrapperBytes);
		promptLedger = observerLedgerForPrompt(ledger, baseResetId, now, Math.floor(available / 2));
		overhead = wrapperBytes + byteLength(observerPrompt(promptLedger, [], now, baseResetId));
		maxBytes = Math.max(0, budget - overhead);
		if (maxBytes < OBSERVER_MIN_CHUNK_BYTES) {
			// Even an empty chunk cannot fit beside the ledger: send nothing, so no entry is marked observed unread.
			return { entries: [], totalTokens: 0, hasMore: true, latestResetId: 0, prompt: "" };
		}
	}
	const read = await sourceEntriesInRange(
		reader,
		{
			afterCoverage: ledger.observationCoverage,
			...(maxEntryId === undefined ? {} : { maxEntryId }),
			maxTokens,
			...(maxBytes === undefined ? {} : { maxBytes }),
		},
		context,
	);
	let entries = read.entries;
	const effectiveResetId = Math.max(baseResetId, read.latestResetId);
	if (budget !== undefined) {
		const promptBytes = (list: SerializedSourceEntry[]) =>
			wrapperBytes + byteLength(observerPrompt(promptLedger, list, now, effectiveResetId));
		// The reset boundary can change which reflections the prompt carries: drop trailing entries until it fits.
		while (entries.length > 1 && promptBytes(entries) > budget) entries = entries.slice(0, -1);
		// A single entry can still exceed the budget (a long non-ASCII message, or a big pool): keep its byte-safe head.
		while (entries.length === 1 && promptBytes(entries) > budget) {
			const entry = entries[0]!;
			const overflow = promptBytes(entries) - budget;
			const markerBytes = byteLength(OBSERVER_TRUNCATION_MARKER);
			const keepBytes = byteLength(entry.text) - overflow - markerBytes;
			if (keepBytes <= 0) break;
			const text = `${prefixByBytes(entry.text, keepBytes)}${OBSERVER_TRUNCATION_MARKER}`;
			if (text === entry.text) break;
			entries = [{ ...entry, text, tokens: estimateStringTokens(text), truncated: true }];
		}
	}
	return {
		entries,
		totalTokens: entries.length === read.entries.length ? read.totalTokens : entries.reduce((sum, entry) => sum + entry.tokens, 0),
		hasMore: read.hasMore || entries.length < read.entries.length,
		latestResetId: read.latestResetId,
		prompt: observerPrompt(promptLedger, entries, now, effectiveResetId),
	};
}

/** Smallest chunk worth sending beside the ledger (below it, the observer sends nothing and coverage stays put). */
const OBSERVER_MIN_CHUNK_BYTES = 1024;

/**
 * A prompt-only copy of `ledger` whose oldest observations (then reflections) are dropped until the empty-chunk
 * observer prompt fits `maxLedgerBytes`. The stored ledger is untouched.
 */
function observerLedgerForPrompt(
	ledger: Readonly<Ledger>,
	resetId: number,
	now: number,
	maxLedgerBytes: number,
): Ledger {
	let current: Ledger = { ...ledger };
	while (byteLength(observerPrompt(current, [], now, resetId)) > maxLedgerBytes) {
		const active = epochActiveObservations(current, resetId);
		if (active.length > 1) {
			const oldest = active[0]!;
			current = { ...current, observations: current.observations.filter((item) => item.id !== oldest.id) };
			continue;
		}
		const reflections = epochReflections(current, resetId);
		if (reflections.length > 1) {
			const oldest = reflections[0]!;
			current = { ...current, reflections: current.reflections.filter((item) => item.id !== oldest.id) };
			continue;
		}
		break;
	}
	return current;
}

async function prepareLedgerDraft(
	tx: Tx,
	conversationId: ConversationId,
	legacy: Readonly<Ledger> | undefined,
): Promise<Ledger> {
	const draft = await tx.doc(LedgerDoc, conversationId);
	if (adoptLegacyIntoDraft(draft, legacy)) {
		await tx.retireDoc(LegacyLedgerDoc, conversationId);
	}
	return draft;
}

function recordObserverFailureState(
	draft: Ledger,
	coverage: number,
	stopReason: string | undefined,
	now: number,
): void {
	const prev = draft.observerFailure;
	const sameCoverage = prev !== undefined && prev !== null && prev.coverage === coverage;
	const attempts = sameCoverage ? prev.attempts + 1 : 1;
	let nextChunkMaxTokens = sameCoverage ? prev.nextChunkMaxTokens : undefined;
	if (stopReason === "length" || stopReason === "timeout") {
		const currentBudget = nextChunkMaxTokens ?? OBSERVER_CHUNK_MAX_TOKENS;
		nextChunkMaxTokens = Math.max(OBSERVER_MIN_CHUNK_MAX_TOKENS, Math.floor(currentBudget / 2));
	}
	draft.observerFailure = {
		coverage,
		attempts,
		lastAttemptAt: now,
		...(stopReason === undefined ? {} : { lastStopReason: stopReason }),
		...(nextChunkMaxTokens === undefined ? {} : { nextChunkMaxTokens }),
	};
}

async function recordFailureOnLedger(
	tx: Tx,
	conversationId: ConversationId,
	legacy: Readonly<Ledger> | undefined,
	phase: ErrorPhase,
	message: string,
	at: number,
	usage?: Usage,
	modelKey?: string,
	observerMeta?: { coverage: number; stopReason?: string },
): Promise<void> {
	if (usage !== undefined && modelKey !== undefined) {
		await recordUsage(tx, conversationId, "models", modelKey, usage);
	}
	const draft = await prepareLedgerDraft(tx, conversationId, legacy);
	setLedgerPhaseError(draft, phase, message, at);
	if (observerMeta !== undefined) {
		recordObserverFailureState(draft, observerMeta.coverage, observerMeta.stopReason, at);
	}
	draft.lastUpdatedAt = at;
}

/**
 * Runs bounded catch-up observer chunks covering `(observationCoverage, upToEntryId]` so compaction can summarize from
 * the ledger instead of falling back to default summarization when unobserved source entries sit before the cut.
 */
export async function catchUpObserver(params: {
	durable: Harness;
	reader: EntriesReader;
	models: Models;
	agent: Agent;
	conversationId: ConversationId;
	upToEntryId: number;
	input: MemoryInput;
	maxChunks?: number;
	timeoutMs?: number;
	now?: number;
	signal?: AbortSignal;
	report?: (error: unknown) => void;
	retryDelaysMs?: readonly number[];
	context: Context;
}): Promise<{ ok: boolean; chunksRecorded: number }> {
	const {
		durable,
		reader,
		models,
		agent,
		conversationId,
		upToEntryId,
		input,
		maxChunks = MAX_CATCH_UP_CHUNKS,
		timeoutMs = CATCH_UP_TIMEOUT_MS,
		signal,
		report,
		retryDelaysMs,
		context,
	} = params;

	const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
	const combinedSignal =
		signal !== undefined && timeoutSignal !== undefined
			? AbortSignal.any([signal, timeoutSignal])
			: (signal ?? timeoutSignal);

	let chunksRecorded = 0;

	const alreadyCovered = async (): Promise<boolean> => {
		const latest = await readLedger(durable, conversationId, context);
		return (latest?.observationCoverage ?? 0) >= upToEntryId;
	};

	for (let chunkIndex = 0; chunkIndex < maxChunks; chunkIndex++) {
		if (signal?.aborted) return { ok: false, chunksRecorded };
		if (timeoutSignal?.aborted) {
			if (await alreadyCovered()) return { ok: true, chunksRecorded };
			// The deadline ran out between chunks: nothing failed for the chunk that was never tried.
			if (chunksRecorded > 0) return { ok: false, chunksRecorded };
			const now = params.now ?? Date.now();
			const latest = (await readLedger(durable, conversationId, context)) ?? emptyLedger();
			const legacy = await durable.snapshot(LegacyLedgerDoc, conversationId, context);
			report?.(new Error("observational-memory catch-up: timed out"));
			await durable.commit(async (tx) => {
				await recordFailureOnLedger(tx, conversationId, legacy, "catch_up", "catch-up timed out", now, undefined, undefined, {
					coverage: latest.observationCoverage,
					stopReason: "timeout",
				});
			}, context);
			return { ok: false, chunksRecorded };
		}
		const legacy = await durable.snapshot(LegacyLedgerDoc, conversationId, context);
		const ledger = (await readLedger(durable, conversationId, context)) ?? emptyLedger();
		if (ledger.observationCoverage >= upToEntryId) return { ok: true, chunksRecorded };

		const now = params.now ?? Date.now();
		const model = resolveMemoryModel(models, agent, input, report).model;
		const chunkMaxTokens = effectiveObserverChunkMaxTokens(ledger);
		const { entries, latestResetId, prompt } = await readObserverChunk({
			reader,
			ledger,
			model,
			maxEntryId: upToEntryId,
			maxTokens: chunkMaxTokens,
			now,
			context,
		});
		if (entries.length === 0) {
			if (latestResetId > (ledger.resetEntryId ?? 0)) {
				await durable.commit(async (tx) => {
					const draft = await prepareLedgerDraft(tx, conversationId, legacy);
					draft.resetEntryId = Math.max(draft.resetEntryId ?? 0, latestResetId);
				}, context);
			}
			return { ok: true, chunksRecorded };
		}

		let reply: AskResult;
		try {
			reply = await askModel({
				models,
				agent,
				input,
				system: OBSERVER_SYSTEM,
				user: prompt,
				now,
				signal: combinedSignal,
				report,
				retryDelaysMs,
				...(model === undefined ? {} : { model }),
			});
		} catch {
			if (await alreadyCovered()) return { ok: true, chunksRecorded };
			if (timeoutSignal?.aborted && !signal?.aborted) {
				report?.(new Error("observational-memory catch-up: timed out"));
				await durable.commit(async (tx) => {
					await recordFailureOnLedger(tx, conversationId, legacy, "catch_up", "catch-up timed out", now, undefined, undefined, {
						coverage: ledger.observationCoverage,
						stopReason: "timeout",
					});
				}, context);
			}
			return { ok: false, chunksRecorded };
		}

		const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
		const rawObservations = parsed !== undefined && Array.isArray(parsed.observations) ? parsed.observations : undefined;
		const sourceIdSet = new Set(entries.map((entry) => String(entry.id)));
		const recorded =
			rawObservations === undefined
				? []
				: rawObservations
						.map((value) => normalizeObservation(value, sourceIdSet))
						.filter((item): item is NonNullable<typeof item> => item !== undefined);

		const allRejected = rawObservations !== undefined && rawObservations.length > 0 && recorded.length === 0;
		if (!reply.ok || rawObservations === undefined || allRejected) {
			// If a concurrent background observer already covered the range, do not fail or record a stale error.
			if (await alreadyCovered()) return { ok: true, chunksRecorded };
			const errorMessage = !reply.ok
				? reply.error
				: allRejected
					? "observer returned no valid observations"
					: "observer returned invalid JSON";
			report?.(new Error(`observational-memory catch-up: ${errorMessage}`));
			await durable.commit(async (tx) => {
				await recordFailureOnLedger(
					tx,
					conversationId,
					legacy,
					"catch_up",
					errorMessage,
					now,
					reply.usage,
					reply.modelKey,
					{ coverage: ledger.observationCoverage, stopReason: reply.ok ? undefined : reply.stopReason },
				);
			}, context);
			return { ok: false, chunksRecorded };
		}

		const lastId = entries[entries.length - 1]!.id;

		await durable.commit(async (tx) => {
			await recordUsage(tx, conversationId, "models", reply.modelKey, reply.usage);
			const draft = await prepareLedgerDraft(tx, conversationId, legacy);
			if (draft.observationCoverage === ledger.observationCoverage) {
				for (const observation of recorded) {
					const item = {
						id: newMemoryId(),
						content: observation.content,
						timestamp: observation.timestamp,
						relevance: observation.relevance,
						sourceEntryIds: [...observation.sourceEntryIds],
						tokenCount: 0,
					};
					item.tokenCount = observationLineTokens(item);
					draft.observations.push(item);
				}
				draft.observationCoverage = lastId;
				if (latestResetId > 0) draft.resetEntryId = Math.max(draft.resetEntryId ?? 0, latestResetId);
				draft.observerFailure = null;
				clearLedgerPhaseError(draft, ["catch_up", "observer"]);
				draft.lastUpdatedAt = now;
			}
		}, context);
		chunksRecorded++;
	}

	const finalLedger = (await readLedger(durable, conversationId, context)) ?? emptyLedger();
	if (finalLedger.observationCoverage >= upToEntryId) return { ok: true, chunksRecorded };
	const remaining = await sourceEntriesInRange(
		reader,
		{ afterCoverage: finalLedger.observationCoverage, maxEntryId: upToEntryId, maxTokens: 1 },
		context,
	);
	return { ok: remaining.entries.length === 0, chunksRecorded };
}

/** Whether the conversation has reached either the observer or reflector token threshold (respecting failure backoff). */
export async function needsConsolidation(
	reader: EntriesReader,
	ledger: Readonly<Ledger>,
	settings: Pick<ObservationalSettings, "observeAfterTokens" | "reflectAfterTokens">,
	context: Context,
	now: number = Date.now(),
): Promise<boolean> {
	if (!isObserverBackedOff(ledger, now)) {
		const pendingObserve = await pendingSourceTokens(
			reader,
			{ afterCoverage: ledger.observationCoverage, stopAt: settings.observeAfterTokens },
			context,
		);
		if (pendingObserve >= settings.observeAfterTokens) return true;
	}
	if (epochActiveObservations(ledger).length === 0 || ledger.observationCoverage <= ledger.reflectionCoverage) {
		return false;
	}
	const pendingReflect = await pendingSourceTokens(
		reader,
		{
			afterCoverage: ledger.reflectionCoverage,
			maxEntryId: ledger.observationCoverage,
			stopAt: settings.reflectAfterTokens,
		},
		context,
	);
	return pendingReflect >= settings.reflectAfterTokens;
}

/** Whether any unobserved or unreflected source exists for a manual forced consolidation run. */
export async function hasPendingConsolidationWork(
	reader: EntriesReader,
	ledger: Readonly<Ledger>,
	context: Context,
): Promise<boolean> {
	const pendingObserve = await pendingSourceTokens(
		reader,
		{ afterCoverage: ledger.observationCoverage, stopAt: 1 },
		context,
	);
	if (pendingObserve > 0) return true;
	if (epochActiveObservations(ledger).length === 0 || ledger.observationCoverage <= ledger.reflectionCoverage) {
		return false;
	}
	const pendingReflect = await pendingSourceTokens(
		reader,
		{
			afterCoverage: ledger.reflectionCoverage,
			maxEntryId: ledger.observationCoverage,
			stopAt: 1,
		},
		context,
	);
	return pendingReflect > 0;
}

/**
 * Creates a non-blocking background `ConsolidateTask` for `conversationId` if none is currently pending or running.
 * Returns the new task id, or `undefined` when a consolidation task is already in flight.
 */
export async function scheduleBackgroundConsolidation(
	durable: Harness,
	conversationId: ConversationId,
	input: MemoryInput,
	context: Context,
): Promise<TaskId<null> | undefined> {
	const taskId = await durable.commit(async (tx) => {
		const running = await tx.scanTasks(
			{ conversationId, kind: ConsolidateTask.definition.name, status: "running" },
			1,
		);
		if (running.items.length > 0) return undefined;
		const pending = await tx.scanTasks(
			{ conversationId, kind: ConsolidateTask.definition.name, status: "pending" },
			1,
		);
		if (pending.items.length > 0) return undefined;
		return tx.createTask(ConsolidateTask, input, {
			ownership: { kind: "conversation" },
			conversationId,
			background: true,
		});
	}, context);
	if (taskId !== undefined) durable.resume();
	return taskId;
}

async function advance(
	runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>,
	context: Context,
	checkpoint: ConsolidateState,
): Promise<void> {
	await runtime.commit(() => ({ status: "running", checkpoint }), context);
}

async function complete(
	runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>,
	context: Context,
): Promise<void> {
	await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
}

/** The background memory consolidation task. */
export const ConsolidateTask = defineTask<MemoryInput, ConsolidateState, null, object>({
	name: observationalPlugin.id("consolidate"),
	version: 2,
	initial: () => ({ phase: "observer", chunksObserved: 0, reflected: false }),
	migrate: (rawInput, rawCheckpoint) => {
		const cp = rawCheckpoint as Partial<ConsolidateState> | null;
		const phase =
			cp?.phase === "observer" || cp?.phase === "reflector" || cp?.phase === "dropper" ? cp.phase : "observer";
		return {
			input: rawInput as MemoryInput,
			checkpoint: {
				phase,
				chunksObserved: typeof cp?.chunksObserved === "number" ? cp.chunksObserved : 0,
				reflected: Boolean(cp?.reflected),
			},
		};
	},
	phases: {
		observer: async (task, runtime, context) => {
			const input = task.input;
			const chunksObserved = task.state.checkpoint.chunksObserved;
			const legacy = await runtime.snapshot(LegacyLedgerDoc, runtime.conversationId, context);
			const ledger = (await readLedger(runtime, runtime.conversationId, context)) ?? emptyLedger();
			const now = runtime.now();
			if (!input.force && isObserverBackedOff(ledger, now)) {
				await advance(runtime, context, { phase: "reflector", chunksObserved, reflected: false });
				return;
			}
			const agent = await runtime.agent(context);
			const model = resolveMemoryModel(runtime.models, agent, input, (error) => runtime.report(error)).model;
			const chunkMaxTokens = effectiveObserverChunkMaxTokens(ledger);
			const { entries, totalTokens, hasMore, latestResetId, prompt } = await readObserverChunk({
				reader: runtime,
				ledger,
				model,
				maxTokens: chunkMaxTokens,
				now,
				context,
			});
			if (entries.length === 0) {
				if (latestResetId > (ledger.resetEntryId ?? 0)) {
					await runtime.commit(async (tx) => {
						const draft = await prepareLedgerDraft(tx, runtime.conversationId, legacy);
						draft.resetEntryId = Math.max(draft.resetEntryId ?? 0, latestResetId);
						return { status: "running", checkpoint: { phase: "reflector", chunksObserved, reflected: false } };
					}, context);
					return;
				}
				await advance(runtime, context, { phase: "reflector", chunksObserved, reflected: false });
				return;
			}
			if (!input.force && totalTokens < input.observeAfterTokens) {
				if (!hasMore) {
					await advance(runtime, context, { phase: "reflector", chunksObserved, reflected: false });
					return;
				}
				// A chunk may close early (before a large entry or a reset, or when threshold > chunk cap); check total backlog.
				const totalPending = await pendingSourceTokens(
					runtime,
					{ afterCoverage: ledger.observationCoverage, stopAt: input.observeAfterTokens },
					context,
				);
				if (totalPending < input.observeAfterTokens) {
					await advance(runtime, context, { phase: "reflector", chunksObserved, reflected: false });
					return;
				}
			}
			const effectiveResetId = Math.max(ledger.resetEntryId ?? 0, latestResetId);
			const reply = await askModel({
				models: runtime.models,
				agent,
				input,
				system: OBSERVER_SYSTEM,
				user: prompt,
				now,
				signal: runtime.signal,
				report: (error) => runtime.report(error),
				...(model === undefined ? {} : { model }),
			});
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			const rawObservations =
				parsed !== undefined && Array.isArray(parsed.observations) ? parsed.observations : undefined;
			const sourceIdSet = new Set(entries.map((entry) => String(entry.id)));
			const recorded =
				rawObservations === undefined
					? []
					: rawObservations
							.map((value) => normalizeObservation(value, sourceIdSet))
							.filter((item): item is NonNullable<typeof item> => item !== undefined);
			const allRejected = rawObservations !== undefined && rawObservations.length > 0 && recorded.length === 0;
			// No usable reply (model error, truncated JSON, all items invalid): leave coverage where it was and back off.
			if (!reply.ok || rawObservations === undefined || allRejected) {
				const errorMessage = !reply.ok
					? reply.error
					: allRejected
						? "observer returned no valid observations"
						: "observer returned invalid JSON";
				runtime.report(new Error(`observational-memory observer: ${errorMessage}`));
				await runtime.commit(async (tx) => {
					await recordFailureOnLedger(
						tx,
						runtime.conversationId,
						legacy,
						"observer",
						errorMessage,
						now,
						reply.usage,
						reply.modelKey,
						{ coverage: ledger.observationCoverage, stopReason: reply.ok ? undefined : reply.stopReason },
					);
					return { status: "running", checkpoint: { phase: "reflector", chunksObserved, reflected: false } };
				}, context);
				return;
			}
			const lastId = entries[entries.length - 1]!.id;
			const nextChunks = chunksObserved + 1;
			const nextPhase = hasMore && nextChunks < MAX_OBSERVER_CHUNKS_PER_RUN ? "observer" : "reflector";
			await runtime.commit(async (tx) => {
				await recordUsage(tx, runtime.conversationId, "models", reply.modelKey, reply.usage);
				const draft = await prepareLedgerDraft(tx, runtime.conversationId, legacy);
				if (draft.observationCoverage === ledger.observationCoverage) {
					for (const observation of recorded) {
						const item = {
							id: newMemoryId(),
							content: observation.content,
							timestamp: observation.timestamp,
							relevance: observation.relevance,
							sourceEntryIds: [...observation.sourceEntryIds],
							tokenCount: 0,
						};
						item.tokenCount = observationLineTokens(item);
						draft.observations.push(item);
					}
					// The chunk was reviewed: coverage advances even when nothing was worth recording.
					draft.observationCoverage = lastId;
					if (latestResetId > 0) draft.resetEntryId = Math.max(draft.resetEntryId ?? 0, latestResetId);
					draft.observerFailure = null;
					clearLedgerPhaseError(draft, ["observer", "catch_up"]);
					draft.lastUpdatedAt = now;
				}
				return {
					status: "running",
					checkpoint: { phase: nextPhase, chunksObserved: nextChunks, reflected: false },
				};
			}, context);
		},
		reflector: async (task, runtime, context) => {
			const input = task.input;
			const chunksObserved = task.state.checkpoint.chunksObserved;
			const legacy = await runtime.snapshot(LegacyLedgerDoc, runtime.conversationId, context);
			const ledger = (await readLedger(runtime, runtime.conversationId, context)) ?? emptyLedger();
			const resetId = ledger.resetEntryId ?? 0;
			const active = epochActiveObservations(ledger, resetId);
			// Reflector only counts observed source entries (capped at observationCoverage) so it never marks unobserved history reflected.
			if (active.length === 0 || ledger.observationCoverage <= ledger.reflectionCoverage) {
				await advance(runtime, context, { phase: "dropper", chunksObserved, reflected: false });
				return;
			}
			if (!input.force) {
				const tokens = await pendingSourceTokens(
					runtime,
					{
						afterCoverage: ledger.reflectionCoverage,
						maxEntryId: ledger.observationCoverage,
						stopAt: input.reflectAfterTokens,
					},
					context,
				);
				if (tokens < input.reflectAfterTokens) {
					await advance(runtime, context, { phase: "dropper", chunksObserved, reflected: false });
					return;
				}
			}
			const now = runtime.now();
			const agent = await runtime.agent(context);
			const currentReflections = epochReflections(ledger, resetId);
			const support = supportCounts(ledger, resetId);
			const model = resolveMemoryModel(runtime.models, agent, input, (error) => runtime.report(error)).model;
			const prompt = memoryPrompt({
				system: REFLECTOR_SYSTEM,
				header: [`Current local time: ${localTimestamp(now)}`],
				reflections: currentReflections.map(reflectionLine),
				observations: active.map((observation) => ({
					line: `${observationLine(observation)} [coverage: ${coverageTier(support, observation.id)}]`,
					relevance: observation.relevance,
				})),
				keep: "relevance",
				budgetBytes: modelPromptBudgetBytes(model),
			});
			const reply = await askModel({
				models: runtime.models,
				agent,
				input,
				system: REFLECTOR_SYSTEM,
				user: prompt,
				now,
				signal: runtime.signal,
				report: (error) => runtime.report(error),
			});
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			const rawReflections =
				parsed !== undefined && Array.isArray(parsed.reflections) ? parsed.reflections : undefined;
			const activeIdSet = new Set(active.map((observation) => observation.id));
			const normalized =
				rawReflections === undefined
					? []
					: rawReflections
							.map((value) => normalizeReflection(value, activeIdSet))
							.filter((item): item is NonNullable<typeof item> => item !== undefined);
			const allRejected = rawReflections !== undefined && rawReflections.length > 0 && normalized.length === 0;
			if (!reply.ok || rawReflections === undefined || allRejected) {
				const errorMessage = !reply.ok
					? reply.error
					: allRejected
						? "reflector returned no valid reflections"
						: "reflector returned invalid JSON";
				runtime.report(new Error(`observational-memory reflector: ${errorMessage}`));
				await runtime.commit(async (tx) => {
					await recordFailureOnLedger(
						tx,
						runtime.conversationId,
						legacy,
						"reflector",
						errorMessage,
						now,
						reply.usage,
						reply.modelKey,
					);
					return { status: "running", checkpoint: { phase: "dropper", chunksObserved, reflected: false } };
				}, context);
				return;
			}
			const known = new Set(currentReflections.map((reflection) => reflection.content));
			const recorded: typeof normalized = [];
			for (const reflection of normalized) {
				if (known.has(reflection.content)) continue;
				known.add(reflection.content);
				recorded.push(reflection);
			}
			const targetCoverage = ledger.observationCoverage;
			await runtime.commit(async (tx) => {
				await recordUsage(tx, runtime.conversationId, "models", reply.modelKey, reply.usage);
				const draft = await prepareLedgerDraft(tx, runtime.conversationId, legacy);
				let won = false;
				if (draft.reflectionCoverage === ledger.reflectionCoverage) {
					for (const reflection of recorded) {
						const item = {
							id: newMemoryId(),
							content: reflection.content,
							supportingObservationIds: [...reflection.supportingObservationIds],
							tokenCount: 0,
						};
						item.tokenCount = estimateStringTokens(reflectionLine(item));
						draft.reflections.push(item);
					}
					draft.reflectionCoverage = Math.min(targetCoverage, draft.observationCoverage);
					clearLedgerPhaseError(draft, ["reflector"]);
					draft.lastUpdatedAt = now;
					won = true;
				}
				return { status: "running", checkpoint: { phase: "dropper", chunksObserved, reflected: won } };
			}, context);
		},
		dropper: async (task, runtime, context) => {
			const input = task.input;
			// Only drop observations after a fresh reflection succeeded in the same cycle so durable facts are crystallized first.
			if (!task.state.checkpoint.reflected) {
				await complete(runtime, context);
				return;
			}
			const legacy = await runtime.snapshot(LegacyLedgerDoc, runtime.conversationId, context);
			const ledger = (await readLedger(runtime, runtime.conversationId, context)) ?? emptyLedger();
			const resetId = ledger.resetEntryId ?? 0;
			const active = epochActiveObservations(ledger, resetId);
			const pool = observationPoolTokens(active);
			const drops = maxDropCount(active, input.observationsPoolTargetTokens);
			if (pool <= input.observationsPoolMaxTokens || drops === 0) {
				await complete(runtime, context);
				return;
			}
			const now = runtime.now();
			const agent = await runtime.agent(context);
			const currentReflections = epochReflections(ledger, resetId);
			const support = supportCounts(ledger, resetId);
			const model = resolveMemoryModel(runtime.models, agent, input, (error) => runtime.report(error)).model;
			const prompt = memoryPrompt({
				system: DROPPER_SYSTEM,
				header: [
					`Active observation pool: ${pool} tokens; target ${input.observationsPoolTargetTokens} tokens.`,
					`Maximum drops allowed this run: ${drops}.`,
				],
				reflections: currentReflections.map(reflectionLine),
				observations: active.map((observation) => ({
					line: `${observationLine(observation)} [coverage: ${coverageTier(support, observation.id)}]`,
					relevance: observation.relevance,
				})),
				observationsTitle: "Active observations",
				keep: "oldest",
				budgetBytes: modelPromptBudgetBytes(model),
			});
			const reply = await askModel({
				models: runtime.models,
				agent,
				input,
				system: DROPPER_SYSTEM,
				user: prompt,
				now,
				signal: runtime.signal,
				report: (error) => runtime.report(error),
			});
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			if (!reply.ok || parsed === undefined || !Array.isArray(parsed.dropIds)) {
				const errorMessage = !reply.ok ? reply.error : "dropper returned invalid JSON";
				runtime.report(new Error(`observational-memory dropper: ${errorMessage}`));
				await runtime.commit(async (tx) => {
					await recordFailureOnLedger(
						tx,
						runtime.conversationId,
						legacy,
						"dropper",
						errorMessage,
						now,
						reply.usage,
						reply.modelKey,
					);
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
				return;
			}
			const activeIds = new Set(active.map((observation) => observation.id));
			const seenDrops = new Set<string>();
			const dropIds: string[] = [];
			for (const rawId of parsed.dropIds as unknown[]) {
				if (typeof rawId !== "string" || !activeIds.has(rawId) || seenDrops.has(rawId)) continue;
				seenDrops.add(rawId);
				dropIds.push(rawId);
				if (dropIds.length >= drops) break;
			}
			await runtime.commit(async (tx) => {
				await recordUsage(tx, runtime.conversationId, "models", reply.modelKey, reply.usage);
				const draft = await prepareLedgerDraft(tx, runtime.conversationId, legacy);
				for (const id of dropIds)
					if (!draft.droppedObservationIds.includes(id)) draft.droppedObservationIds.push(id);
				clearLedgerPhaseError(draft, ["dropper"]);
				draft.lastUpdatedAt = now;
				return { status: "terminal", outcome: { status: "completed", result: null } };
			}, context);
		},
	},
	abort: async (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});
