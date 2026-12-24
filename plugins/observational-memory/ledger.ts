// The observational memory ledger, one Durable conversation document per conversation: timestamped observations rated
// by relevance, durable reflections distilled from them, the ids dropped to keep the pool under its cap, and the
// entry ids each stage covered up to. The compaction hook renders its summary from this ledger instead of asking a
// model to re-summarize the raw history; the recall tool reads the same document.

import type { JsonObject } from "@earendil-works/pi-roam/v1";
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { observationalPlugin } from "./plugin.ts";

export const RELEVANCE_VALUES = ["low", "medium", "high", "critical"] as const;
export type Relevance = (typeof RELEVANCE_VALUES)[number];

export type Observation = {
	id: string;
	content: string;
	timestamp: string;
	relevance: Relevance;
	sourceEntryIds: string[];
	tokenCount: number;
}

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
};

export const LedgerDoc = defineDoc<Ledger>({
	kind: observationalPlugin.id("ledger"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({
		observations: [],
		reflections: [],
		droppedObservationIds: [],
		observationCoverage: 0,
		reflectionCoverage: 0,
	}),
	checkpointWhen: () => true,
});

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
export function observationLineTokens(observation: Pick<Observation, "id" | "timestamp" | "relevance" | "content">): number {
	return estimateStringTokens(observationLine(observation as Observation));
}

/** The active observations: recorded and not dropped, in the order recorded. */
export function activeObservations(ledger: Ledger): Observation[] {
	const dropped = new Set(ledger.droppedObservationIds);
	return ledger.observations.filter((observation) => !dropped.has(observation.id));
}

/** The rendered tokens of the active observation pool. */
export function observationPoolTokens(observations: readonly Observation[]): number {
	return observations.reduce((sum, observation) => sum + observationLineTokens(observation), 0);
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

/**
 * The compaction summary from the ledger: every reflection, then the active observations that fit `maxTokens`, the
 * newest kept when the pool is over the cap (the oldest are the dropper's first candidates anyway). Empty when the
 * ledger has nothing to say, so the default summarizer runs.
 */
export function renderSummary(ledger: Ledger, maxTokens: number): string {
	const reflections = ledger.reflections;
	const active = activeObservations(ledger);
	let start = 0;
	let tokens = observationPoolTokens(active);
	while (start < active.length && tokens > maxTokens) {
		tokens -= observationLineTokens(active[start]!);
		start++;
	}
	const observations = active.slice(start);
	if (reflections.length === 0 && observations.length === 0) return "";
	const parts: string[] = [CONTEXT_USAGE_INSTRUCTIONS];
	if (reflections.length > 0) parts.push(`## Reflections\n${reflections.map(reflectionLine).join("\n")}`);
	if (observations.length > 0) parts.push(`## Observations\n${observations.map(observationLine).join("\n")}`);
	return parts.join("\n\n");
}

/** What recall_observations answers: matching observations (active or dropped) and reflections, by id or text. */
export function recall(
	ledger: Ledger,
	query: string | undefined,
): { observations: Observation[]; reflections: Reflection[] } {
	const needle = query?.trim().toLowerCase() ?? "";
	const match = (id: string, text: string) =>
		needle === "" || id.toLowerCase().includes(needle) || text.toLowerCase().includes(needle);
	const observations = ledger.observations.filter((observation) => match(observation.id, observation.content));
	const reflections = ledger.reflections.filter((reflection) => match(reflection.id, reflection.content));
	return {
		observations: observations.map((observation) => ({ ...observation })),
		reflections: reflections.map((reflection) => ({ ...reflection })),
	};
}

/** Whether `observation` came back from a model with valid fields for the chunk's source ids. */
export function validObservation(value: unknown, allowedSourceIds: readonly string[]): value is {
	timestamp: string;
	content: string;
	relevance: Relevance;
	sourceEntryIds: string[];
} {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	if (typeof record.timestamp !== "string" || record.timestamp === "") return false;
	if (typeof record.content !== "string" || record.content.trim() === "") return false;
	if (typeof record.relevance !== "string" || !(RELEVANCE_VALUES as readonly string[]).includes(record.relevance)) {
		return false;
	}
	if (!Array.isArray(record.sourceEntryIds) || record.sourceEntryIds.length === 0) return false;
	const allowed = new Set(allowedSourceIds);
	return record.sourceEntryIds.every((id) => typeof id === "string" && allowed.has(id));
}

/** Whether `reflection` came back from a model with valid fields for the active observation ids. */
export function validReflection(value: unknown, allowedObservationIds: readonly string[]): value is {
	content: string;
	supportingObservationIds: string[];
} {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Record<string, unknown>;
	if (typeof record.content !== "string" || record.content.trim() === "") return false;
	if (/\r|\n/.test(record.content)) return false;
	if (!Array.isArray(record.supportingObservationIds) || record.supportingObservationIds.length === 0) return false;
	const allowed = new Set(allowedObservationIds);
	return record.supportingObservationIds.every((id) => typeof id === "string" && allowed.has(id));
}
