// The observational memory ledger, one Durable conversation document per conversation: timestamped observations rated
// by relevance, durable reflections distilled from them, the ids dropped to keep the pool under its cap, and the
// entry ids each stage covered up to. The compaction hook renders its summary from this ledger instead of asking a
// model to re-summarize the raw history; the recall tool reads the same document.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationId, DocumentReader } from "@earendil-works/pi-roam/v1/worker";
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { observationalPlugin } from "./plugin.ts";

export const RELEVANCE_VALUES = ["low", "medium", "high", "critical"] as const;
export type Relevance = (typeof RELEVANCE_VALUES)[number];

export const ERROR_PHASES = ["observer", "reflector", "dropper", "catch_up"] as const;
export type ErrorPhase = (typeof ERROR_PHASES)[number];

export type LedgerError = {
	phase: ErrorPhase;
	message: string;
	at: number;
};

/** Backoff and chunk-shrinking state for repeated observer failures at the same coverage point. */
export type ObserverFailureState = {
	coverage: number;
	attempts: number;
	lastAttemptAt: number;
	lastStopReason?: string;
	nextChunkMaxTokens?: number;
};

export type Observation = {
	id: string;
	content: string;
	timestamp: string;
	relevance: Relevance;
	sourceEntryIds: string[];
	tokenCount: number;
};

export type Reflection = {
	id: string;
	content: string;
	supportingObservationIds: string[];
	tokenCount: number;
};

/** The ledger document. `observationCoverage` and `reflectionCoverage` are the last entry id each stage covered (0: none). */
export type Ledger = {
	observations: Observation[];
	reflections: Reflection[];
	droppedObservationIds: string[];
	observationCoverage: number;
	reflectionCoverage: number;
	/** Highest `pi.reset` entry id seen; summary and consolidation prompts only include memories from `>= resetEntryId`. */
	resetEntryId?: number;
	lastUpdatedAt?: number;
	lastError?: LedgerError | null;
	/** Active error per consolidation phase so a later phase succeeding does not hide an earlier failure. */
	errors?: Partial<Record<ErrorPhase, LedgerError>>;
	observerFailure?: ObserverFailureState | null;
};

export function emptyLedger(): Ledger {
	return {
		observations: [],
		reflections: [],
		droppedObservationIds: [],
		observationCoverage: 0,
		reflectionCoverage: 0,
		resetEntryId: 0,
		lastError: null,
		errors: {},
		observerFailure: null,
	};
}

/** Maximum stored length for provider/parse error messages persisted on the ledger. */
export const MAX_ERROR_MESSAGE_CHARS = 240;

/** Flattens newlines and caps an error message so provider blobs never bloat the ledger or UI. */
export function sanitizeErrorMessage(message: string): string {
	const flat = message.replace(/[\r\n]+/g, " ").trim();
	if (flat.length <= MAX_ERROR_MESSAGE_CHARS) return flat;
	return `${flat.slice(0, MAX_ERROR_MESSAGE_CHARS - 1)}…`;
}

/** All active phase errors on `ledger`, newest first (falls back to legacy `lastError`). */
export function allLedgerErrors(ledger: Readonly<Ledger>): LedgerError[] {
	const map = ledger.errors;
	if (map !== undefined) {
		const list: LedgerError[] = [];
		for (const phase of ERROR_PHASES) {
			const entry = map[phase];
			if (entry !== undefined) list.push({ ...entry });
		}
		if (list.length > 0) return list.sort((a, b) => b.at - a.at);
		return [];
	}
	return ledger.lastError ? [{ ...ledger.lastError }] : [];
}

/** Newest active error across phases (or null when clean). */
export function latestLedgerError(ledger: Readonly<Ledger>): LedgerError | null {
	return allLedgerErrors(ledger)[0] ?? null;
}

/** Records a failure for one phase without clobbering other phases' errors. */
export function setLedgerPhaseError(draft: Ledger, phase: ErrorPhase, message: string, at: number): void {
	const next: LedgerError = { phase, message: sanitizeErrorMessage(message), at };
	if (draft.errors === undefined) {
		draft.errors = {};
		if (draft.lastError) draft.errors[draft.lastError.phase] = { ...draft.lastError };
	}
	draft.errors[phase] = next;
	draft.lastError = latestLedgerError(draft);
}

/** Clears errors for the named phases and recomputes `lastError` from any remaining phase failures. */
export function clearLedgerPhaseError(draft: Ledger, phases: readonly ErrorPhase[]): void {
	if (draft.errors === undefined) {
		if (draft.lastError && phases.includes(draft.lastError.phase)) draft.lastError = null;
		return;
	}
	for (const phase of phases) delete draft.errors[phase];
	draft.lastError = latestLedgerError(draft);
}

/** Rewindable conversation ledger (`ledger-v2`) so forks inherit memory as of their fork entry. */
export const LedgerDoc = defineDoc<Ledger>({
	kind: observationalPlugin.id("ledger-v2"),
	version: 1,
	scope: "conversation",
	history: "rewindable",
	fork: "asOf",
	initial: emptyLedger,
	checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

/** Pre-v0.2 ledger (`history: "latest", fork: "initial"`), kept read-only/adoptable so existing sessions never hit a scope mismatch. */
export const LegacyLedgerDoc = defineDoc<Ledger>({
	kind: observationalPlugin.id("ledger"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: emptyLedger,
	checkpointWhen: () => true,
});

/** Reads the conversation's ledger, falling back to a pre-v0.2 legacy document if v2 has not been written yet. */
export async function readLedger(
	reader: DocumentReader,
	conversationId: ConversationId,
	context: Context,
): Promise<Readonly<Ledger> | undefined> {
	const current = await reader.snapshot(LedgerDoc, conversationId, context);
	if (current !== undefined) return current;
	return reader.snapshot(LegacyLedgerDoc, conversationId, context);
}

/** Copies a pre-v0.2 legacy ledger into a brand-new v2 draft in place; no-op once v2 has data. */
export function adoptLegacyIntoDraft(draft: Ledger, legacy: Readonly<Ledger> | undefined): boolean {
	if (legacy === undefined) return false;
	if (
		draft.observations.length > 0 ||
		draft.reflections.length > 0 ||
		draft.droppedObservationIds.length > 0 ||
		draft.observationCoverage > 0 ||
		draft.reflectionCoverage > 0 ||
		(draft.resetEntryId ?? 0) > 0
	) {
		return false;
	}
	for (const observation of legacy.observations) {
		draft.observations.push({ ...observation, sourceEntryIds: [...observation.sourceEntryIds] });
	}
	for (const reflection of legacy.reflections) {
		draft.reflections.push({ ...reflection, supportingObservationIds: [...reflection.supportingObservationIds] });
	}
	for (const id of legacy.droppedObservationIds) {
		draft.droppedObservationIds.push(id);
	}
	draft.observationCoverage = legacy.observationCoverage;
	draft.reflectionCoverage = legacy.reflectionCoverage;
	if (legacy.resetEntryId !== undefined) draft.resetEntryId = legacy.resetEntryId;
	if (legacy.lastUpdatedAt !== undefined) draft.lastUpdatedAt = legacy.lastUpdatedAt;
	if (legacy.lastError !== undefined) draft.lastError = legacy.lastError ? { ...legacy.lastError } : null;
	if (legacy.errors !== undefined) {
		draft.errors = {};
		for (const phase of ERROR_PHASES) {
			const entry = legacy.errors[phase];
			if (entry !== undefined) draft.errors[phase] = { ...entry };
		}
	}
	if (legacy.observerFailure !== undefined) {
		draft.observerFailure = legacy.observerFailure ? { ...legacy.observerFailure } : null;
	}
	return true;
}

const MEMORY_ID_PATTERN = /^[a-f0-9]{12}$/;

/** Whether `text` is a 12-hex observational memory id. */
export function isMemoryId(text: string): boolean {
	return MEMORY_ID_PATTERN.test(text);
}

/** A fresh 12-hex memory id. */
export function newMemoryId(): string {
	let id = "";
	while (id.length < 12) id += Math.floor(Math.random() * 16).toString(16);
	return id;
}

/** Rough token estimate, the same 4 chars per token the pi extension uses. */
export function estimateStringTokens(text: string): number {
	return Math.ceil(text.length / 4);
}

/** An observation line as summaries show it: `[id] YYYY-MM-DD HH:MM [relevance] content`. */
export function observationLine(observation: Observation): string {
	return `[${observation.id}] ${observation.timestamp} [${observation.relevance}] ${observation.content}`;
}

/** A reflection line as summaries show it: `[id] content`. */
export function reflectionLine(reflection: Reflection): string {
	return `[${reflection.id}] ${reflection.content}`;
}

/** The rendered token count of an observation line (id, timestamp, relevance and content). */
export function observationLineTokens(
	observation: Pick<Observation, "id" | "timestamp" | "relevance" | "content">,
): number {
	return estimateStringTokens(observationLine(observation as Observation));
}

/** The active observations: recorded and not dropped, in the order recorded. */
export function activeObservations(ledger: Readonly<Ledger>): Observation[] {
	const dropped = new Set(ledger.droppedObservationIds);
	return ledger.observations.filter((observation) => !dropped.has(observation.id));
}

/** The rendered tokens of the active observation pool. */
export function observationPoolTokens(observations: readonly Observation[]): number {
	return observations.reduce((sum, observation) => sum + observationLineTokens(observation), 0);
}

/** The rendered tokens of the reflection pool. */
export function reflectionPoolTokens(reflections: readonly Reflection[]): number {
	return reflections.reduce((sum, reflection) => sum + estimateStringTokens(reflectionLine(reflection)), 0);
}

/** How many observations the dropper may drop this run: enough to reach the target at the pool's average size. */
export function maxDropCount(observations: readonly Observation[], targetTokens: number): number {
	const tokens = observationPoolTokens(observations);
	if (observations.length === 0 || tokens <= targetTokens) return 0;
	const average = tokens / observations.length;
	if (!(average > 0)) return 0;
	return Math.min(observations.length, Math.max(1, Math.ceil((tokens - targetTokens) / average)));
}

const CONTEXT_USAGE_INSTRUCTIONS = `These are condensed memories from earlier in this session.

- Reflections: stable, long-lived facts about the user, project, decisions, and constraints. Reflection lines include ids in brackets.
- Observations: timestamped events from the conversation history, in chronological order. Observation lines include ids in brackets.

Treat these as past records. When entries conflict, the most recent observation reflects the latest known state. Work that prior observations describe as completed should not be redone unless the user explicitly asks to revisit it.

When exact source context is needed for precision or traceability, call recall_observations with the relevant observation or reflection id.`;

/** Whether `observation` belongs to the context epoch starting at `resetEntryId` (`0` = all observations). */
export function observationInEpoch(observation: Observation, resetEntryId: number): boolean {
	if (resetEntryId <= 0) return true;
	return observation.sourceEntryIds.some((raw) => {
		const id = Number(raw);
		return Number.isInteger(id) && id >= resetEntryId;
	});
}

/** Active observations belonging to the current context epoch (`>= resetEntryId`). */
export function epochActiveObservations(
	ledger: Readonly<Ledger>,
	resetEntryId: number = ledger.resetEntryId ?? 0,
): Observation[] {
	const active = activeObservations(ledger);
	if (resetEntryId <= 0) return active;
	return active.filter((observation) => observationInEpoch(observation, resetEntryId));
}

/** Reflections grounded in observations from the current context epoch (`>= resetEntryId`). */
export function epochReflections(
	ledger: Readonly<Ledger>,
	resetEntryId: number = ledger.resetEntryId ?? 0,
): Reflection[] {
	if (resetEntryId <= 0) return [...ledger.reflections];
	const epochObsIds = new Set<string>();
	for (const observation of ledger.observations) {
		if (observationInEpoch(observation, resetEntryId)) epochObsIds.add(observation.id);
	}
	return ledger.reflections.filter((reflection) =>
		reflection.supportingObservationIds.some((id) => epochObsIds.has(id)),
	);
}

/**
 * The compaction summary from the ledger: current-epoch reflections (newest kept within budget), then active
 * current-epoch observations that fit `maxTokens` (trimming oldest low-relevance entries before higher relevance so
 * critical facts survive). Empty when the current epoch has nothing to say, so the default summarizer runs.
 */
export function renderSummary(
	ledger: Readonly<Ledger>,
	maxTokens: number,
	options?: { resetEntryId?: number; maxReflectionTokens?: number },
): string {
	const effectiveResetId = Math.max(ledger.resetEntryId ?? 0, options?.resetEntryId ?? 0);
	const reflectionCap = options?.maxReflectionTokens ?? maxTokens;

	const rawReflections = epochReflections(ledger, effectiveResetId);
	let refStart = 0;
	let refTokens = reflectionPoolTokens(rawReflections);
	while (refStart < rawReflections.length && refTokens > reflectionCap) {
		refTokens -= estimateStringTokens(reflectionLine(rawReflections[refStart]!));
		refStart++;
	}
	const reflections = rawReflections.slice(refStart);

	const active = epochActiveObservations(ledger, effectiveResetId);
	let obsTokens = observationPoolTokens(active);
	const kept = active.map(() => true);
	if (obsTokens > maxTokens) {
		for (const tier of RELEVANCE_VALUES) {
			if (obsTokens <= maxTokens) break;
			for (let i = 0; i < active.length && obsTokens > maxTokens; i++) {
				if (!kept[i] || active[i]!.relevance !== tier) continue;
				kept[i] = false;
				obsTokens -= observationLineTokens(active[i]!);
			}
		}
	}
	const observations = active.filter((_, index) => kept[index]);

	if (reflections.length === 0 && observations.length === 0) return "";
	const parts: string[] = [CONTEXT_USAGE_INSTRUCTIONS];
	if (reflections.length > 0) parts.push(`## Reflections\n${reflections.map(reflectionLine).join("\n")}`);
	if (observations.length > 0) parts.push(`## Observations\n${observations.map(observationLine).join("\n")}`);
	return parts.join("\n\n");
}

/** What recall_observations answers for keyword/list queries: matching observations (active or dropped) and reflections. */
export function recall(
	ledger: Readonly<Ledger>,
	query: string | undefined,
): { observations: Observation[]; reflections: Reflection[] } {
	const needle = query?.trim().toLowerCase() ?? "";
	const match = (id: string, text: string) =>
		needle === "" || id.toLowerCase().includes(needle) || text.toLowerCase().includes(needle);
	const observations = ledger.observations.filter((observation) => match(observation.id, observation.content));
	const reflections = ledger.reflections.filter((reflection) => match(reflection.id, reflection.content));
	return {
		observations: observations.map((observation) => ({
			...observation,
			sourceEntryIds: [...observation.sourceEntryIds],
		})),
		reflections: reflections.map((reflection) => ({
			...reflection,
			supportingObservationIds: [...reflection.supportingObservationIds],
		})),
	};
}

export type ResolvedMemoryRecall = {
	found: boolean;
	reflections: Reflection[];
	observations: Array<{ observation: Observation; status: "active" | "dropped" }>;
	missingSupportingObservationIds: string[];
	sourceEntryIds: number[];
	invalidSourceEntryIds: string[];
};

/** Resolves an exact 12-hex observation or reflection id into its matched records, supporting observations, and numeric source entry ids. */
export function resolveRecallById(ledger: Readonly<Ledger>, memoryId: string): ResolvedMemoryRecall {
	const id = memoryId.trim().toLowerCase();
	const dropped = new Set(ledger.droppedObservationIds);
	const observationsById = new Map<string, Observation>();
	for (const observation of ledger.observations) {
		if (!observationsById.has(observation.id)) observationsById.set(observation.id, observation);
	}

	const matchedReflections = ledger.reflections.filter((reflection) => reflection.id.toLowerCase() === id);
	const directObservations = ledger.observations.filter((observation) => observation.id.toLowerCase() === id);

	if (matchedReflections.length === 0 && directObservations.length === 0) {
		return {
			found: false,
			reflections: [],
			observations: [],
			missingSupportingObservationIds: [],
			sourceEntryIds: [],
			invalidSourceEntryIds: [],
		};
	}

	const seenObs = new Set<string>();
	const observations: Array<{ observation: Observation; status: "active" | "dropped" }> = [];
	const missingSupportingObservationIds: string[] = [];

	const addObservation = (observation: Observation) => {
		if (seenObs.has(observation.id)) return;
		seenObs.add(observation.id);
		observations.push({
			observation: { ...observation, sourceEntryIds: [...observation.sourceEntryIds] },
			status: dropped.has(observation.id) ? "dropped" : "active",
		});
	};

	for (const observation of directObservations) addObservation(observation);

	for (const reflection of matchedReflections) {
		for (const supportId of reflection.supportingObservationIds) {
			const supported = observationsById.get(supportId);
			if (supported === undefined) {
				if (!missingSupportingObservationIds.includes(supportId)) missingSupportingObservationIds.push(supportId);
			} else {
				addObservation(supported);
			}
		}
	}

	const numericIds = new Set<number>();
	const invalidSourceEntryIds: string[] = [];
	for (const { observation } of observations) {
		for (const rawId of observation.sourceEntryIds) {
			const parsed = Number(rawId);
			if (Number.isInteger(parsed) && parsed > 0) {
				numericIds.add(parsed);
			} else if (!invalidSourceEntryIds.includes(rawId)) {
				invalidSourceEntryIds.push(rawId);
			}
		}
	}

	return {
		found: true,
		reflections: matchedReflections.map((reflection) => ({
			...reflection,
			supportingObservationIds: [...reflection.supportingObservationIds],
		})),
		observations,
		missingSupportingObservationIds,
		sourceEntryIds: [...numericIds].sort((a, b) => a - b),
		invalidSourceEntryIds,
	};
}

export type NormalizedObservation = {
	timestamp: string;
	content: string;
	relevance: Relevance;
	sourceEntryIds: string[];
};

export type NormalizedReflection = {
	content: string;
	supportingObservationIds: string[];
};

/**
 * Validates and normalizes a model-returned observation: coerces integer source ids to strings, keeps only the
 * allowed subset (requiring at least one), and flattens newlines so line-oriented summaries stay intact.
 */
export function normalizeObservation(
	value: unknown,
	allowedSourceIds: readonly string[] | ReadonlySet<string>,
): NormalizedObservation | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Record<string, unknown>;
	if (typeof record.timestamp !== "string" || record.timestamp.trim() === "") return undefined;
	if (typeof record.content !== "string") return undefined;
	const content = record.content.replace(/[\r\n]+/g, " ").trim();
	if (content === "") return undefined;
	if (typeof record.relevance !== "string" || !(RELEVANCE_VALUES as readonly string[]).includes(record.relevance)) {
		return undefined;
	}
	if (!Array.isArray(record.sourceEntryIds) || record.sourceEntryIds.length === 0) return undefined;
	const allowed = allowedSourceIds instanceof Set ? allowedSourceIds : new Set(allowedSourceIds);
	const kept: string[] = [];
	const seen = new Set<string>();
	for (const rawId of record.sourceEntryIds) {
		const id =
			typeof rawId === "number" && Number.isInteger(rawId)
				? String(rawId)
				: typeof rawId === "string"
					? rawId.trim()
					: undefined;
		if (id === undefined || !allowed.has(id) || seen.has(id)) continue;
		seen.add(id);
		kept.push(id);
	}
	if (kept.length === 0) return undefined;
	return {
		timestamp: record.timestamp.trim(),
		content,
		relevance: record.relevance as Relevance,
		sourceEntryIds: kept,
	};
}

/** Whether `observation` came back from a model with valid fields for the chunk's source ids. */
export function validObservation(
	value: unknown,
	allowedSourceIds: readonly string[],
): value is NormalizedObservation {
	return normalizeObservation(value, allowedSourceIds) !== undefined;
}

/**
 * Validates and normalizes a model-returned reflection: keeps only allowed active observation ids (deduped, requiring
 * at least one) and rejects multiline content.
 */
export function normalizeReflection(
	value: unknown,
	allowedObservationIds: readonly string[] | ReadonlySet<string>,
): NormalizedReflection | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Record<string, unknown>;
	if (typeof record.content !== "string" || record.content.trim() === "") return undefined;
	if (/\r|\n/.test(record.content)) return undefined;
	if (!Array.isArray(record.supportingObservationIds) || record.supportingObservationIds.length === 0) return undefined;
	const allowed = allowedObservationIds instanceof Set ? allowedObservationIds : new Set(allowedObservationIds);
	const kept: string[] = [];
	const seen = new Set<string>();
	for (const rawId of record.supportingObservationIds) {
		const id = typeof rawId === "string" ? rawId.trim() : undefined;
		if (id === undefined || !allowed.has(id) || seen.has(id)) continue;
		seen.add(id);
		kept.push(id);
	}
	if (kept.length === 0) return undefined;
	return {
		content: record.content.trim(),
		supportingObservationIds: kept,
	};
}

/** Whether `reflection` came back from a model with valid fields for the active observation ids. */
export function validReflection(
	value: unknown,
	allowedObservationIds: readonly string[],
): value is NormalizedReflection {
	return normalizeReflection(value, allowedObservationIds) !== undefined;
}
