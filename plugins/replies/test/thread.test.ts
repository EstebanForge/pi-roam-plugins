// What a suggestion is grounded in besides the talk: what the agent can do here, and where its thread stands.
import assert from "node:assert/strict";
import { it } from "node:test";
import { askedIn, type Offer, quoted } from "../ask.ts";
import { abilities } from "../can.ts";
import { offeredIn } from "../contract.worker.ts";
import { fileIn } from "../names.ts";

const ARCHIVE: Offer = { id: "archive", says: "Puts it away.", ends: true };

it("lists the groups of tools the agent can call, in their own words, without what sets them up", () => {
	const session = { name: "pi__sessions__session", description: "Sessions: make one,\n archive." };
	const other = { name: "a__b", description: `Long ${"x".repeat(500)}` };
	const archive = { name: "pi__sessions__session__archive" };
	const configure = { name: "pi__sessions__session__configure" };
	const own = { name: "a__b__go", namespace: other };
	const off = { name: "pi__sessions__session__make" };
	const lines = abilities({
		callable: [{ name: "bash" }, archive, configure, own],
		extensions: [{ tools: [{ name: "bash" }] }, { namespace: session, tools: [archive, configure, off, own] }],
	});
	assert.equal(lines[0], "Sessions: make one, archive. (archive)");
	assert.match(lines[1] ?? "", /^Long x+… \(go\)$/);
	assert.equal(lines.length, 2);
});

it("takes together what an answer offers by all who can read it", () => {
	const says = (...steps: string[]) => ({ offers: () => ({ steps, asks: false }) });
	const asks = { offers: () => ({ steps: [], asks: true }) };
	assert.equal(offeredIn([{ offers: () => undefined }], "Hello"), undefined);
	assert.deepEqual(offeredIn([says("a", "b"), asks, says("b")], "Hello"), { steps: ["a", "b"], asks: true });
});

it("quotes both beside the conversation, and nothing where nothing is known", () => {
	const turns = [{ by: "agent", text: "Done." }] as const;
	const text = quoted(turns, { thread: ["It is a piece."], can: ["Sessions (archive)"], press: [ARCHIVE] });
	assert.match(text, /<agent-can>\n- Sessions \(archive\)\n<\/agent-can>/);
	assert.match(text, /<thread>\n- It is a piece\.\n<\/thread>/);
	assert.match(text, /<can-press>\n- archive: Puts it away\.\n<\/can-press>/);
	assert.doesNotMatch(quoted(turns), /agent-can|<thread>|can-press/);
});

it("puts what ends a finished thread first, and leaves it out while something is open", () => {
	const given = (open: unknown, close: unknown, press: readonly Offer[], replies: unknown[] = ["Test it"]) =>
		askedIn(JSON.stringify({ open, close, replies, key: null }), press)?.steps.map((step) =>
			step.kind === "say" ? step.text : step,
		);
	const words = "Put it on main, then archive this session";
	const archive = { kind: "do", action: "archive" };
	assert.deepEqual(given([], null, [ARCHIVE]), [archive, "Test it"]);
	assert.deepEqual(given([], words, [ARCHIVE]), [archive, "Test it"], "the press does it, not the agent");
	assert.deepEqual(given([], null, [ARCHIVE], ["Test it", { do: "archive" }]), ["Test it", archive], "in its order");
	assert.deepEqual(given(["the footer"], null, [ARCHIVE], ["Test it", { do: "archive" }]), ["Test it"]);
	assert.deepEqual(given([], words, []), [words, "Test it"]);
	assert.deepEqual(given(["the footer"], words, []), ["Test it"]);
	assert.deepEqual(given(undefined, words, [ARCHIVE]), ["Test it"]);
});

it("takes the actions that can be pressed, among the words, and none that is made up", () => {
	const press = [{ id: "a.changes", says: "Shows the changes.", ends: false }];
	const replies = ["Commit it", { do: "a.changes" }, { do: "b.deploy" }, { do: 3 }, null, { do: "a.changes" }];
	assert.deepEqual(askedIn(JSON.stringify({ open: ["a question"], replies, key: null }), press)?.steps, [
		{ kind: "say", text: "Commit it" },
		{ kind: "do", action: "a.changes" },
	]);
});

it("finds the file an answer names to be looked at, and no code, address or pattern", () => {
	assert.equal(fileIn("Written up in `docs/Hosting.md`, by `src/cost.ts`."), "docs/Hosting.md");
	assert.equal(fileIn("First `a.png`, then [the second](shots/b.png)."), "shots/b.png");
	assert.equal(fileIn("See [the docs](https://example.com/a.md) and `*.md`."), undefined);
	assert.equal(fileIn("```sh\ncat `x.md`\n```\nDone."), undefined);
});
