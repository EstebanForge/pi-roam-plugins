// What the model is asked and what its answer gives, without a session.
import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { askedIn, KEY_MAX, QUOTED_MAX, quoted, REPLIES_MAX } from "../ask.ts";
import { cheapest } from "../cheap.ts";
import { placeOf } from "../find.ts";
import { strokeOf } from "../stroke.ts";
import type { Turn } from "../turns.ts";

it("quotes the newest turns that fit, oldest first, and keeps the end of a long answer", () => {
	const turns: Turn[] = Array.from({ length: 60 }, (_, at) => ({
		by: at % 2 === 0 ? "user" : "agent",
		text: `turn ${at} ${"x".repeat(1_000)}`,
	}));
	turns.push({ by: "agent", text: `${"y".repeat(20_000)} Shall I commit it?` });
	const text = quoted(turns);
	assert.ok(text.length < QUOTED_MAX + 500);
	assert.ok(text.includes("Shall I commit it?"));
	assert.ok(!text.includes("turn 0 "));
	assert.ok(text.indexOf("turn 58 ") < text.indexOf("turn 59 "));
});

it("reads the answer, fenced or not, and leaves out what is no reply", () => {
	const answer = `Here you go:
\`\`\`json
{"key": " Shall I  commit it?", "replies": ["→ Commit  it", "Commit it", "", "${"z".repeat(100)}", 3, null, "Test {phone} first"]}
\`\`\``;
	const given = {
		key: "Shall I commit it?",
		steps: [
			{ kind: "say", text: "Commit it" },
			{ kind: "say", text: "Test {phone} first" },
		],
	} as const;
	assert.deepEqual(askedIn(answer), given);
	assert.deepEqual(askedIn('{"replies": []}'), { key: null, steps: [] });
	assert.equal(askedIn("I can't say."), undefined);
	assert.equal(askedIn('{"key": "Shall I?"}'), undefined);
	assert.equal(askedIn(JSON.stringify({ replies: ["a", "b", "c", "d", "e", "f"] }))?.steps.length, REPLIES_MAX);
	assert.equal(askedIn(JSON.stringify({ key: "k".repeat(KEY_MAX + 1), replies: [] }))?.key, null);
});

it("finds the marked words in the answer as shown, whatever its Markdown", () => {
	const found = (shown: string, words: string) => {
		const place = placeOf(shown, words);
		return place && shown.slice(place.start, place.end);
	};
	const shown = "Shall I push it? No. The file is in the branch.\nShall I push it? (Or wait.)";
	assert.equal(placeOf(shown, "Shall I push it?")?.start, shown.lastIndexOf("Shall"), "the last of them");
	assert.equal(found(shown, "**Shall I `push` it?**"), "Shall I push it?");
	assert.equal(found(shown, "the *file* is in"), "The file is in");
	assert.equal(found("See PR 12 and merge it.", "[PR 12](https://example.com/12) and merge it"), "PR 12 and merge it");
	assert.equal(found("Đẩy lên nhé? 👍 Được 𝒜𝒷𝒸", "Đẩy lên nhé?"), "Đẩy lên nhé?");
	assert.equal(found(shown, "Shall I delete it?"), undefined);
	assert.equal(found(shown, "it?"), undefined);
});

it("picks the cheapest model with a price below the session's own", () => {
	const info = (model: string, input: number, output: number, contextWindow = 200_000) => ({
		model: ids.model(model),
		name: model,
		reasoning: true,
		thinkingLevels: [],
		contextWindow,
		cost: { input, output, cacheRead: 0, cacheWrite: 0 },
	});
	const offered = [
		info("opus", 4, 20),
		info("haiku", 0.1, 0.5),
		info("sonnet", 2, 10),
		info("free", 0, 0),
		info("tiny", 0.01, 0.01, 8_000),
	];
	const best = (own: string, orOwn = false, inPerOut = 60) => cheapest(offered, { own, inPerOut, orOwn })?.model;
	assert.equal(best("opus"), "haiku");
	assert.equal(best("haiku"), undefined);
	assert.equal(best("haiku", true), "haiku");
	assert.equal(best("gone", true), undefined);
});

it("draws the same stroke for the same line, whatever its length", () => {
	for (const width of [6, 80, 700]) {
		const stroke = strokeOf(width, 22, 1);
		assert.deepEqual(stroke, strokeOf(width, 22, 1));
		assert.doesNotMatch(JSON.stringify(stroke), /NaN|null|Infinity/);
	}
	assert.notDeepEqual(strokeOf(80, 22, 0), strokeOf(80, 22, 1));
});
