import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { DEFAULTS, parseModel } from "../config.ts";
import { afterCoverage, isSourceEntry, localTimestamp, parseJsonObject, serializeEntry } from "../consolidate.ts";
import {
	type Ledger,
	type Observation,
	activeObservations,
	maxDropCount,
	observationLine,
	observationLineTokens,
	observationPoolTokens,
	recall,
	renderSummary,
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
});
