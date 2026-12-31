import assert from "node:assert/strict";
import { it } from "node:test";
import {
	type Due,
	forgotten,
	freshOf,
	outOf,
	passedOver,
	quietFor,
	seenOf,
	shown,
	TOGETHER,
	type Told,
	withRows,
} from "../rules.ts";

const NOW = Date.UTC(2026, 0, 5, 12);
const words = { several: (side: string, count: number) => `${count} ${side}` };
const due = (place: string, kind: Due["kind"], more: Partial<Due> = {}): Due => ({
	key: `${kind}:${place}`,
	place,
	from: kind === "done" ? "answer" : "request",
	stamp: 1,
	kind,
	title: place,
	line: `${place} says`,
	go: `/at/w/${place}`,
	...more,
});
/** What is known after `these` were told at `now`. */
const after = (these: readonly Due[], told: ReadonlyMap<string, Told> = new Map(), now = NOW) => {
	const { notes, rows } = shown(these, told, now, words);
	return { notes, told: withRows(told, rows) };
};

it("tells one thing as itself, and a press leads there", () => {
	const { notes, told } = after([due("Cart", "done")]);
	assert.deepEqual(notes, [{ tag: "Cart", kind: "done", title: "Cart", line: "Cart says", go: "/at/w/Cart" }]);
	assert.deepEqual(outOf(told), ["Cart"]);
	assert.deepEqual(freshOf([due("Cart", "done")], told), [], "never twice");
	assert.equal(freshOf([due("Cart", "done", { stamp: 2 })], told).length, 1, "a later answer is another");
});

it("makes one of several, those told just before among them", () => {
	const first = after([due("Cart", "done")]);
	const next = after([due("Docs", "done"), due("Login", "done")], first.told, NOW + TOGETHER - 1);
	assert.deepEqual(next.notes, [{ tag: "done", kind: "done", title: "3 done", line: "Docs, Login, Cart", go: "/" }]);
	assert.deepEqual(outOf(next.told), ["done"], "the one before is in it");
	const late = after([due("Late", "done")], next.told, NOW + 3 * TOGETHER);
	assert.equal(late.notes[0]?.tag, "Late", "much later is one of its own");
	assert.deepEqual(outOf(late.told).sort(), ["Late", "done"]);
});

it("never hides a question among what is finished", () => {
	const { notes } = after([due("Cart", "done"), due("Docs", "done"), due("Login", "needs")]);
	assert.deepEqual(
		notes.map(({ title, tag }) => [title, tag]),
		[
			["Login", "Login"],
			["2 done", "done"],
		],
	);
});

it("lets a session that asks again replace its own", () => {
	const first = after([due("Cart", "needs")]);
	const again = after([due("Cart", "needs", { key: "another", stamp: 5 })], first.told, NOW + 1_000);
	assert.equal(again.notes.length, 1);
	assert.equal(again.notes[0]?.tag, "Cart");
	assert.deepEqual(outOf(again.told), ["Cart"]);
});

it("says a session that asks once, whatever else it answered", () => {
	const both = after([due("Cart", "done"), due("Cart", "needs")]);
	assert.deepEqual(
		both.notes.map(({ kind }) => kind),
		["needs"],
	);
	const asked = after([due("Cart", "needs")]);
	const then = after([due("Cart", "done")], asked.told, NOW + 1_000);
	assert.deepEqual(then.notes, [], "its last words after the question are no news");
	assert.deepEqual(freshOf([due("Cart", "done")], then.told), []);
});

it("takes back what was seen, was answered or is in front", () => {
	const { told } = after([due("Cart", "done"), due("Docs", "done"), due("Login", "needs")]);
	const found = [due("Docs", "done"), due("Login", "needs")];
	assert.deepEqual(
		seenOf(found, told, new Set()).map(({ place }) => place),
		["Cart"],
	);
	assert.deepEqual(
		outOf(withRows(told, seenOf(found, told, new Set()))).sort(),
		["Login", "done"],
		"one of two is left",
	);
	const front = seenOf(found, told, new Set(["Login"]));
	assert.deepEqual(front.map(({ place }) => place).sort(), ["Cart", "Login"]);
	assert.deepEqual(freshOf(found, withRows(told, front)), [], "seen is not told again");
});

it("forgets what nothing asks for any more, in time", () => {
	const row = passedOver(due("Cart", "done"), NOW);
	const told = withRows(new Map(), [row]);
	assert.deepEqual(forgotten([], told, NOW + 60_000), []);
	assert.deepEqual(forgotten([], told, NOW + 3 * 24 * 60 * 60_000), [row.key]);
	assert.deepEqual(forgotten([due("Cart", "done")], told, NOW + 3 * 24 * 60 * 60_000), []);
});

it("keeps quiet hours where the person is, over midnight too", () => {
	const night = { on: true, from: "22:00", to: "07:00" };
	const at = (hour: number, minute = 0) => Date.UTC(2026, 0, 5, hour, minute);
	assert.equal(quietFor(night, "UTC", at(21, 59)), 0);
	assert.equal(quietFor(night, "UTC", at(22)), 9 * 60 * 60_000);
	assert.equal(quietFor(night, "UTC", at(6, 30)), 30 * 60_000);
	assert.equal(quietFor(night, "UTC", at(7)), 0);
	assert.equal(quietFor(night, "Asia/Ho_Chi_Minh", at(15)), 9 * 60 * 60_000, "22:00 there");
	assert.equal(quietFor({ ...night, on: false }, "UTC", at(23)), 0);
	assert.equal(quietFor({ on: true, from: "08:00", to: "08:00" }, "UTC", at(8)), 0, "no hours at all");
	assert.ok(quietFor(night, "No/Where", at(23)) >= 0);
});
