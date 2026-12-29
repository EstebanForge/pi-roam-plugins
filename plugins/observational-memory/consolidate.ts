// The background memory task: after a run answers, the observer reads the source entries since its coverage and
// records observations; when enough new tokens gathered, the reflector distills durable reflections; when the
// observation pool is over its cap, the dropper marks the safest observations dropped. Each stage is a phase, its
// result committed to the conversation's ledger document in the same commit that advances the phase.
//
// Entry ids are numbers. Coverage is the id of the last entry a stage read; a stage only advances it after a model
// reply parsed, and only when the ledger's coverage is still the one it read (a second task that ran meanwhile wins).

import type { Context } from "@earendil-works/pi-roam/v1";
import { INPUT_ENTRY, inputAuthor, type InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { Message, TextContent, ToolResultMessage } from "@earendil-works/pi-roam/v1/worker";
import { defineTask, type TaskRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	type Ledger,
	LedgerDoc,
	activeObservations,
	estimateStringTokens,
	maxDropCount,
	newMemoryId,
	observationLine,
	observationLineTokens,
	observationPoolTokens,
	reflectionLine,
	validObservation,
	validReflection,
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
};

/** The task's checkpoint: the stage to run next. */
export type ConsolidateState = {
	phase: "observer" | "reflector" | "dropper";
};

/**
 * Source entry kinds the memory agents read: the harness's input entry (a person's typed message, a subagent's report,
 * another session's agent message), Durable's own continuation, assistant messages, tool results, and a person's
 * answer to a question the agent asked.
 */
const SOURCE_KINDS = new Set([INPUT_ENTRY, "pi.user", "pi.assistant", "pi.tool-result", "pi.things.reply"]);

/** Whether the memory agents read `entry`: a source kind, or a drawn input a person sent (a widget's send). */
export function isSourceEntry(entry: { kind: string; data?: unknown }): boolean {
	return SOURCE_KINDS.has(entry.kind) || inputAuthor(entry)?.kind === "person";
}

/** Most tokens of source text one observer call gets; a longer backlog is read in chunks, oldest first. */
export const OBSERVER_CHUNK_MAX_TOKENS = 60_000;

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

function roleLine(message: Message, author?: InputAuthor): string | undefined {
	const time = localTimestamp(message.timestamp);
	const text = messageText(message).trim();
	if (text === "") return undefined;
	if (message.role === "user") {
		// Only a person's input is a user assertion; an agent, subagent or plugin input keeps its sender in the label.
		const label = author === undefined || author.kind === "person" ? "User" : `Input from ${author.kind} ${author.name}`;
		return `[${label} @ ${time}]: ${text}`;
	}
	if (message.role === "assistant") return `[Assistant @ ${time}]: ${text}`;
	return `[Tool result for ${(message as ToolResultMessage).toolName} @ ${time}]: ${text}`;
}

/** One source entry as the observer reads it: its source id label, then its messages. */
export function serializeEntry(entry: { id: number; model?: readonly Message[]; author?: InputAuthor }): string {
	const lines = (entry.model ?? [])
		.map((message) => roleLine(message, entry.author))
		.filter((line): line is string => line !== undefined);
	if (lines.length === 0) return "";
	return `[Source entry id: ${entry.id}]\n${lines.join("\n\n")}`;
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

type AskResult = { ok: true; text: string } | { ok: false };

async function ask(
	runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>,
	context: Context,
	input: MemoryInput,
	system: string,
	user: string,
): Promise<AskResult> {
	try {
		const agent = await runtime.agent(context);
		const ref = input.model ? { provider: input.model.provider, modelId: input.model.id } : agent.model;
		if (ref === undefined) return { ok: false };
		const model = runtime.models.getModel(ref.provider, ref.modelId);
		if (model === undefined) return { ok: false };
		const maxTokens = Math.min(input.agentMaxTokens, model.maxTokens > 0 ? model.maxTokens : input.agentMaxTokens);
		const message = await runtime.models.completeSimple(
			model,
			{
				systemPrompt: system,
				messages: [{ role: "user", content: [{ type: "text", text: user }], timestamp: runtime.now() }],
			},
			{ maxTokens, cacheRetention: "none", signal: runtime.signal },
		);
		if (message.stopReason !== "stop") return { ok: false };
		const text = message.content
			.filter((block): block is TextContent => block.type === "text")
			.map((block) => block.text)
			.join("\n");
		return { ok: true, text };
	} catch (error) {
		if (runtime.signal.aborted) throw error;
		return { ok: false };
	}
}

/** Source entries after `coverage`, each with its serialized text and token estimate, capped to `maxTokens`. */
async function entriesAfter(
	runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>,
	context: Context,
	coverage: number,
	maxTokens: number,
): Promise<{ id: number; text: string; tokens: number; truncated: boolean }[]> {
	const view = await runtime.context(runtime.conversationId, context);
	const entries: { id: number; text: string; tokens: number; truncated: boolean }[] = [];
	let used = 0;
	for (const entry of view.entries) {
		if (!isSourceEntry(entry)) continue;
		if (!afterCoverage(entry.id, coverage)) continue;
		let text = serializeEntry({ id: entry.id, model: entry.model, author: inputAuthor(entry) });
		if (text === "") continue;
		let tokens = estimateStringTokens(text);
		let truncated = false;
		if (used + tokens > maxTokens) {
			if (entries.length > 0) break;
			// The first entry alone is over the budget: keep its head so one huge tool result cannot block coverage.
			text = `${text.slice(0, maxTokens * 4)}\n… [truncated to fit the observer budget]`;
			tokens = estimateStringTokens(text);
			truncated = true;
		}
		entries.push({ id: entry.id, text, tokens, truncated });
		used += tokens;
		if (truncated) break;
	}
	return entries;
}

function emptyLedger(): Ledger {
	return { observations: [], reflections: [], droppedObservationIds: [], observationCoverage: 0, reflectionCoverage: 0 };
}

function coverageTier(supportCount: Map<string, number>, id: string): string {
	const count = supportCount.get(id) ?? 0;
	return count === 0 ? "none" : count === 1 ? "partial" : "strong";
}

function supportCounts(ledger: Ledger): Map<string, number> {
	const counts = new Map<string, number>();
	for (const reflection of ledger.reflections) {
		for (const id of reflection.supportingObservationIds) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return counts;
}

async function advance(
	runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>,
	context: Context,
	phase: ConsolidateState["phase"],
): Promise<void> {
	await runtime.commit(() => ({ status: "running", checkpoint: { phase } }), context);
}

async function complete(runtime: TaskRuntime<MemoryInput, ConsolidateState, null, object>, context: Context): Promise<void> {
	await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
}

/** The memory task. */
export const ConsolidateTask = defineTask<MemoryInput, ConsolidateState, null, object>({
	name: observationalPlugin.id("consolidate"),
	version: 1,
	initial: () => ({ phase: "observer" }),
	phases: {
		observer: async (task, runtime, context) => {
			const input = task.input;
			const ledger = (await runtime.snapshot(LedgerDoc, runtime.conversationId, context)) ?? emptyLedger();
			const entries = await entriesAfter(runtime, context, ledger.observationCoverage, OBSERVER_CHUNK_MAX_TOKENS);
			const tokens = entries.reduce((sum, entry) => sum + entry.tokens, 0);
			if (entries.length === 0 || tokens < input.observeAfterTokens) {
				await advance(runtime, context, "reflector");
				return;
			}
			const active = activeObservations(ledger);
			const chunk = entries.map((entry) => entry.text).join("\n\n");
			const prompt = [
				`Current local time: ${localTimestamp(runtime.now())}`,
				`## Current reflections\n${ledger.reflections.length === 0 ? "(none yet)" : ledger.reflections.map(reflectionLine).join("\n")}`,
				`## Current observations\n${active.length === 0 ? "(none yet)" : active.map(observationLine).join("\n")}`,
				`## New conversation chunk\n${chunk}`,
			].join("\n\n");
			const reply = await ask(runtime, context, input, OBSERVER_SYSTEM, prompt);
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			// No usable reply (model error, truncated JSON): leave coverage where it was so the chunk is read again.
			if (parsed === undefined || !Array.isArray(parsed.observations)) {
				await advance(runtime, context, "reflector");
				return;
			}
			const sourceIds = entries.map((entry) => String(entry.id));
			const recorded = (parsed.observations as unknown[]).filter((value) => validObservation(value, sourceIds));
			const lastId = entries[entries.length - 1]!.id;
			await runtime.commit(
				async (tx) => {
					const draft = await tx.doc(LedgerDoc, runtime.conversationId);
					if (draft.observationCoverage === ledger.observationCoverage) {
						for (const observation of recorded) {
							const item = {
								id: newMemoryId(),
								content: observation.content.trim(),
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
					}
					return { status: "running", checkpoint: { phase: "reflector" } };
				},
				context,
			);
		},
		reflector: async (task, runtime, context) => {
			const input = task.input;
			const ledger = (await runtime.snapshot(LedgerDoc, runtime.conversationId, context)) ?? emptyLedger();
			const entries = await entriesAfter(runtime, context, ledger.reflectionCoverage, OBSERVER_CHUNK_MAX_TOKENS);
			const tokens = entries.reduce((sum, entry) => sum + entry.tokens, 0);
			const active = activeObservations(ledger);
			if (entries.length === 0 || tokens < input.reflectAfterTokens || active.length === 0) {
				await advance(runtime, context, "dropper");
				return;
			}
			const support = supportCounts(ledger);
			const prompt = [
				`Current local time: ${localTimestamp(runtime.now())}`,
				`## Current reflections\n${ledger.reflections.length === 0 ? "(none yet)" : ledger.reflections.map(reflectionLine).join("\n")}`,
				`## Current observations\n${active.map((observation) => `${observationLine(observation)} [coverage: ${coverageTier(support, observation.id)}]`).join("\n")}`,
			].join("\n\n");
			const reply = await ask(runtime, context, input, REFLECTOR_SYSTEM, prompt);
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			if (parsed === undefined || !Array.isArray(parsed.reflections)) {
				await advance(runtime, context, "dropper");
				return;
			}
			const activeIds = active.map((observation) => observation.id);
			const known = new Set(ledger.reflections.map((reflection) => reflection.content));
			const recorded = (parsed.reflections as unknown[])
				.filter((value) => validReflection(value, activeIds))
				.filter((reflection) => !known.has(reflection.content.trim()));
			const lastId = entries[entries.length - 1]!.id;
			await runtime.commit(
				async (tx) => {
					const draft = await tx.doc(LedgerDoc, runtime.conversationId);
					if (draft.reflectionCoverage === ledger.reflectionCoverage) {
						for (const reflection of recorded) {
							const item = {
								id: newMemoryId(),
								content: reflection.content.trim(),
								supportingObservationIds: [...reflection.supportingObservationIds],
								tokenCount: 0,
							};
							item.tokenCount = estimateStringTokens(reflectionLine(item));
							draft.reflections.push(item);
						}
						draft.reflectionCoverage = lastId;
					}
					return { status: "running", checkpoint: { phase: "dropper" } };
				},
				context,
			);
		},
		dropper: async (task, runtime, context) => {
			const input = task.input;
			const ledger = (await runtime.snapshot(LedgerDoc, runtime.conversationId, context)) ?? emptyLedger();
			const active = activeObservations(ledger);
			const pool = observationPoolTokens(active);
			const drops = maxDropCount(active, input.observationsPoolTargetTokens);
			if (pool <= input.observationsPoolMaxTokens || drops === 0) {
				await complete(runtime, context);
				return;
			}
			const support = supportCounts(ledger);
			const prompt = [
				`Active observation pool: ${pool} tokens; target ${input.observationsPoolTargetTokens} tokens.`,
				`Maximum drops allowed this run: ${drops}.`,
				`## Current reflections\n${ledger.reflections.length === 0 ? "(none yet)" : ledger.reflections.map(reflectionLine).join("\n")}`,
				`## Active observations\n${active.map((observation) => `${observationLine(observation)} [coverage: ${coverageTier(support, observation.id)}]`).join("\n")}`,
			].join("\n\n");
			const reply = await ask(runtime, context, input, DROPPER_SYSTEM, prompt);
			const parsed = reply.ok ? parseJsonObject(reply.text) : undefined;
			if (parsed === undefined || !Array.isArray(parsed.dropIds)) {
				await complete(runtime, context);
				return;
			}
			const activeIds = new Set(active.map((observation) => observation.id));
			const dropIds = (parsed.dropIds as unknown[])
				.filter((id): id is string => typeof id === "string" && activeIds.has(id))
				.slice(0, drops);
			await runtime.commit(
				async (tx) => {
					const draft = await tx.doc(LedgerDoc, runtime.conversationId);
					for (const id of dropIds) if (!draft.droppedObservationIds.includes(id)) draft.droppedObservationIds.push(id);
					return { status: "terminal", outcome: { status: "completed", result: null } };
				},
				context,
			);
		},
	},
	abort: async (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});
