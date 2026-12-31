import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { DEFAULTS, parseModel } from "../config.ts";
import {
	OBSERVER_CHUNK_MAX_TOKENS,
	OBSERVER_TOOL_RESULT_MAX_CHARS,
	afterCoverage,
	effectiveObserverChunkMaxTokens,
	isObserverBackedOff,
	isSourceEntry,
	localTimestamp,
	observerBackoffDelayMs,
	parseJsonObject,
	serializeEntry,
} from "../consolidate.ts";
import {
	type Ledger,
	MAX_ERROR_MESSAGE_CHARS,
	type Observation,
	activeObservations,
	allLedgerErrors,
	clearLedgerPhaseError,
	epochActiveObservations,
	epochReflections,
	latestLedgerError,
	maxDropCount,
	normalizeObservation,
	normalizeReflection,
	observationLineTokens,
	observationPoolTokens,
	recall,
	renderSummary,
	sanitizeErrorMessage,
	setLedgerPhaseError,
	validObservation,
	validReflection,
} from "../ledger.ts";

function observation(id: string, content: string, relevance: Observation["relevance"] = "medium"): Observation {
	const item = { id, content, timestamp: "2026-12-24 10:00", relevance, sourceEntryIds: ["e1"], tokenCount: 0 };
	item.tokenCount = observationLineTokens(item);
	return item;
}

function ledger(partial: Partial<Ledger> = {}): Ledger {
	return {
		observations: [],
		reflections: [],
		droppedObservationIds: [],
		observationCoverage: 0,
		reflectionCoverage: 0,
		...partial,
	};
}

describe("observational memory", () => {
	it("renders reflections and active observations into the compaction summary", () => {
		const state = ledger({
			observations: [observation("aaaaaaaaaaaa", "User chose Lucia for auth."), observation("bbbbbbbbbbbb", "Dropped fact.")],
			reflections: [{ id: "cccccccccccc", content: "User prefers short answers.", supportingObservationIds: ["aaaaaaaaaaaa"], tokenCount: 10 }],
			droppedObservationIds: ["bbbbbbbbbbbb"],
		});
		const summary = renderSummary(state, 10_000);
		assert.match(summary, /## Reflections/);
		assert.match(summary, /\[cccccccccccc\] User prefers short answers\./);
		assert.match(summary, /\[aaaaaaaaaaaa\] 2026-12-24 10:00 \[medium\] User chose Lucia for auth\./);
		assert.ok(!summary.includes("Dropped fact."));
		assert.equal(renderSummary(ledger(), 10_000), "");
	});

	it("trims the oldest observations when the pool is over the cap", () => {
		const observations = [observation("aaaaaaaaaaaa", "x".repeat(400)), observation("bbbbbbbbbbbb", "y".repeat(400))];
		const state = ledger({ observations });
		const summary = renderSummary(state, observationPoolTokens(observations) - 1);
		assert.ok(!summary.includes("aaaaaaaaaaaa"));
		assert.ok(summary.includes("bbbbbbbbbbbb"));
	});

	it("recalls memory by id or text", () => {
		const state = ledger({ observations: [observation("aaaaaaaaaaaa", "User chose Lucia."), observation("bbbbbbbbbbbb", "Tests pass.")] });
		assert.equal(recall(state, "aaaaaaaaaaaa").observations.length, 1);
		assert.equal(recall(state, "lucia").observations.length, 1);
		assert.equal(recall(state, undefined).observations.length, 2);
	});

	it("validates model output against the chunk and the active ids", () => {
		const good = { timestamp: "2026-12-24 10:00", content: "User chose Lucia.", relevance: "high", sourceEntryIds: ["e1"] };
		assert.equal(validObservation(good, ["e1"]), true);
		assert.equal(validObservation({ ...good, sourceEntryIds: ["nope"] }, ["e1"]), false);
		assert.equal(validObservation({ ...good, relevance: "urgent" }, ["e1"]), false);
		assert.equal(validReflection({ content: "User prefers Lucia.", supportingObservationIds: ["aaaaaaaaaaaa"] }, ["aaaaaaaaaaaa"]), true);
		assert.equal(validReflection({ content: "two\nlines", supportingObservationIds: ["aaaaaaaaaaaa"] }, ["aaaaaaaaaaaa"]), false);
	});

	it("counts drops toward the pool target", () => {
		const observations = Array.from({ length: 4 }, (_, i) => observation(String(i).repeat(12), "z".repeat(400)));
		const tokens = observationPoolTokens(observations);
		assert.ok(maxDropCount(observations, tokens - 1) >= 1);
		assert.equal(maxDropCount(observations, tokens + 10), 0);
		assert.equal(activeObservations(ledger({ observations, droppedObservationIds: [observations[0]!.id] })).length, 3);
	});

	it("serializes source entries with their id label and parses JSON replies", () => {
		const text = serializeEntry({
			id: 42,
			model: [
				{ role: "user", content: [{ type: "text", text: "hello" }], timestamp: 0 },
				{ role: "assistant", content: [{ type: "text", text: "hi" }], api: "a", provider: "p", model: "m", usage: {} as never, stopReason: "stop", timestamp: 0 },
			],
		});
		assert.match(text, /\[Source entry id: 42\]/);
		assert.match(text, /\[User @ /);
		assert.match(text, /\[Assistant @ /);
		assert.deepEqual(parseJsonObject('sure: {"observations": []} done'), { observations: [] });
		assert.equal(parseJsonObject("no json"), undefined);
		assert.match(localTimestamp(new Date(2026, 11, 24, 9, 5).getTime()), /^2026-12-24 09:05$/);
	});

	it("reads a person's typed input and labels a non-person input by its sender", () => {
		assert.equal(isSourceEntry({ kind: "pi.harness.input" }), true);
		assert.equal(isSourceEntry({ kind: "pi.user" }), true);
		assert.equal(isSourceEntry({ kind: "pi.assistant" }), true);
		assert.equal(isSourceEntry({ kind: "pi.tool-result" }), true);
		assert.equal(isSourceEntry({ kind: "pi.things.reply" }), true);
		// A drawn input a person sent (a widget's send), and a plugin's drawn news that nobody typed.
		assert.equal(isSourceEntry({ kind: "pi.widget.send", data: { harness: "drawn", author: { kind: "person", person: "p1", name: "Esteban" } } }), true);
		assert.equal(isSourceEntry({ kind: "pi.webhook.news", data: { harness: "drawn", author: { kind: "plugin", plugin: "x", name: "x" } } }), false);
		assert.equal(isSourceEntry({ kind: "pi.harness.summary" }), false);

		const message: Message = { role: "user", content: [{ type: "text", text: "we're not doing the second warehouse" }], timestamp: 0 };
		assert.match(serializeEntry({ id: 7, model: [message] }), /\[User @ /);
		assert.match(
			serializeEntry({
				id: 8,
				model: [message],
				author: { kind: "subagent", conversation: conversationKey(1 as never), name: "scout", outcome: "answered" },
			}),
			/\[Input from subagent scout @ /,
		);
	});

	it("compares entry ids as numbers, not strings", () => {
		assert.equal(afterCoverage(10, 9), true);
		assert.equal(afterCoverage(9, 10), false);
		assert.equal(afterCoverage(1, 0), true);
	});

	it("parses a memory model as provider/id", () => {
		assert.deepEqual(parseModel("anthropic/claude-sonnet-5-5"), { provider: "anthropic", id: "claude-sonnet-5-5" });
		assert.equal(parseModel(""), undefined);
		assert.equal(parseModel("no-slash"), undefined);
		assert.equal(DEFAULTS.passive, false);
	});

	it("preserves critical observations over newer low-relevance observations and caps reflections in renderSummary", () => {
		const crit = observation("111111111111", "Critical constraint ".repeat(15), "critical");
		const lowNewer = observation("222222222222", "Trivial note ".repeat(15), "low");
		const highNewest = observation("333333333333", "Important choice ".repeat(15), "high");
		const cap = observationPoolTokens([crit, highNewest]);
		const state = ledger({ observations: [crit, lowNewer, highNewest] });
		const summary = renderSummary(state, cap);
		assert.ok(summary.includes("111111111111"), "old critical observation must survive over newer low");
		assert.ok(!summary.includes("222222222222"), "low-relevance observation should be trimmed first");
		assert.ok(summary.includes("333333333333"), "high-relevance observation must remain");
		assert.ok(
			summary.indexOf("111111111111") < summary.indexOf("333333333333"),
			"chronological order must be preserved",
		);

		const r1 = { id: "aaaaaaaaaaaa", content: `Old reflection ${"a".repeat(200)}`, supportingObservationIds: ["111111111111"], tokenCount: 60 };
		const r2 = { id: "bbbbbbbbbbbb", content: `New reflection ${"b".repeat(200)}`, supportingObservationIds: ["333333333333"], tokenCount: 60 };
		const refSummary = renderSummary(ledger({ reflections: [r1, r2] }), 10_000, { maxReflectionTokens: 70 });
		assert.ok(!refSummary.includes("aaaaaaaaaaaa"), "oldest reflection should be trimmed when over cap");
		assert.ok(refSummary.includes("bbbbbbbbbbbb"), "newest reflection must remain");
	});

	it("isolates renderSummary and epoch helpers after a pi.reset boundary while keeping recall intact", () => {
		const pre = { ...observation("111111111111", "Pre-handoff secret.", "high"), sourceEntryIds: ["5"] };
		const handoff = { ...observation("222222222222", "Handoff focus: billing API.", "critical"), sourceEntryIds: ["10"] };
		const post = { ...observation("333333333333", "Post-handoff update.", "medium"), sourceEntryIds: ["12"] };
		const preRef = { id: "aaaaaaaaaaaa", content: "Pre-handoff reflection.", supportingObservationIds: ["111111111111"], tokenCount: 10 };
		const postRef = { id: "bbbbbbbbbbbb", content: "Post-handoff reflection.", supportingObservationIds: ["222222222222"], tokenCount: 10 };
		const state = ledger({
			observations: [pre, handoff, post],
			reflections: [preRef, postRef],
			resetEntryId: 10,
		});
		assert.deepEqual(
			epochActiveObservations(state).map((o) => o.id),
			["222222222222", "333333333333"],
		);
		assert.deepEqual(
			epochReflections(state).map((r) => r.id),
			["bbbbbbbbbbbb"],
		);
		const summary = renderSummary(state, 10_000);
		assert.ok(!summary.includes("Pre-handoff"), "pre-handoff memories must not leak into summary");
		assert.ok(summary.includes("Handoff focus: billing API."));
		assert.ok(summary.includes("Post-handoff reflection."));
		// Recall still recovers pre-handoff memories.
		assert.equal(recall(state, "Pre-handoff").observations.length, 1);
	});

	it("normalizes integer source ids, keeps valid subsets, flattens observation newlines, and validates reflections", () => {
		const norm = normalizeObservation(
			{ timestamp: "2026-12-30 10:00", content: "Line one\nLine two", relevance: "high", sourceEntryIds: [12, "999", 12] },
			["12", "13"],
		);
		assert.deepEqual(norm, {
			timestamp: "2026-12-30 10:00",
			content: "Line one Line two",
			relevance: "high",
			sourceEntryIds: ["12"],
		});
		assert.equal(
			normalizeObservation({ timestamp: "2026-12-30 10:00", content: "Bad", relevance: "high", sourceEntryIds: [999] }, ["12"]),
			undefined,
		);
		const ref = normalizeReflection(
			{ content: "  Keep Postgres  ", supportingObservationIds: ["aaaaaaaaaaaa", "missing", "aaaaaaaaaaaa"] },
			["aaaaaaaaaaaa"],
		);
		assert.deepEqual(ref, { content: "Keep Postgres", supportingObservationIds: ["aaaaaaaaaaaa"] });
	});

	it("tracks errors per phase with capped messages and computes observer failure backoff", () => {
		const state = ledger();
		const huge = `Error line 1\n${"x".repeat(400)}`;
		setLedgerPhaseError(state, "observer", huge, 100);
		assert.equal(state.lastError?.phase, "observer");
		assert.ok((state.lastError?.message.length ?? 0) <= MAX_ERROR_MESSAGE_CHARS);
		assert.ok(!state.lastError?.message.includes("\n"));

		setLedgerPhaseError(state, "reflector", "reflector timeout", 200);
		assert.equal(allLedgerErrors(state).length, 2);
		assert.equal(latestLedgerError(state)?.phase, "reflector");

		// Clearing reflector must NOT clear observer's active error.
		clearLedgerPhaseError(state, ["reflector"]);
		assert.equal(latestLedgerError(state)?.phase, "observer");
		assert.equal(sanitizeErrorMessage("a\nb"), "a b");

		const backedOff = ledger({
			observationCoverage: 10,
			observerFailure: { coverage: 10, attempts: 2, lastAttemptAt: 1_000, lastStopReason: "length", nextChunkMaxTokens: 30_000 },
		});
		assert.equal(observerBackoffDelayMs(1), 30_000);
		assert.equal(observerBackoffDelayMs(2), 60_000);
		assert.equal(isObserverBackedOff(backedOff, 1_000 + 59_999), true);
		assert.equal(isObserverBackedOff(backedOff, 1_000 + 60_000), false);
		assert.equal(effectiveObserverChunkMaxTokens(backedOff), 30_000);
		assert.equal(effectiveObserverChunkMaxTokens(ledger({ observationCoverage: 11, observerFailure: backedOff.observerFailure })), OBSERVER_CHUNK_MAX_TOKENS);
	});

	it("labels pi.reset as Handoff, skips recall_observations tool output, and caps large tool results", () => {
		assert.equal(isSourceEntry({ kind: "pi.reset" }), true);
		const handoffText = serializeEntry({
			id: 9,
			kind: "pi.reset",
			model: [{ role: "user", content: [{ type: "text", text: "Continue on billing." }], timestamp: 0 }],
		});
		assert.match(handoffText, /\[Handoff @ /);

		const recallEcho = serializeEntry({
			id: 10,
			kind: "pi.tool-result",
			model: [
				{
					role: "toolResult",
					toolCallId: "tc1",
					toolName: "recall_observations",
					content: [{ type: "text", text: "recalled memory text" }],
					isError: false,
					timestamp: 0,
				},
			],
		});
		assert.equal(recallEcho, "", "recall_observations output must not echo back into observer");

		const hugeTool = serializeEntry(
			{
				id: 11,
				kind: "pi.tool-result",
				model: [
					{
						role: "toolResult",
						toolCallId: "tc2",
						toolName: "bash",
						content: [{ type: "text", text: "Z".repeat(OBSERVER_TOOL_RESULT_MAX_CHARS + 500) }],
						isError: false,
						timestamp: 0,
					},
				],
			},
			{ maxToolResultChars: OBSERVER_TOOL_RESULT_MAX_CHARS },
		);
		assert.match(hugeTool, /… \[truncated\]$/);
		assert.ok(hugeTool.length < OBSERVER_TOOL_RESULT_MAX_CHARS + 120);
	});
});
