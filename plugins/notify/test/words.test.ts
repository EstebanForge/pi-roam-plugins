import assert from "node:assert/strict";
import { it } from "node:test";
import { lineOf, safe } from "../words.ts";

it("says the first plain sentence of an answer", () => {
	assert.equal(lineOf("**Done.** The cart has Apple Pay now."), "Done.");
	assert.equal(
		lineOf("## Result\n\nThe `cart` now has [Apple Pay](https://x.dev/a?b=c), as you asked. More below.\n\n- one"),
		"The cart now has Apple Pay, as you asked.",
	);
	assert.equal(lineOf("```openui-lang\nroot = Col([a])\n```\n\nAll three are done."), "All three are done.");
	assert.equal(lineOf("| a | b |\n| --- | --- |\n| 1 | 2 |\n\n1. Version 1.2 is out."), "Version 1.2 is out.");
	assert.equal(lineOf("# Only a title"), "Only a title");
	assert.equal(lineOf(""), "");
});

it("cuts a long one at a word", () => {
	const line = lineOf(`It ${"changes a great deal ".repeat(20)}and ends.`);
	assert.ok(line.length <= 140 && /\w…$/.test(line), line);
});

it("leaves out what looks like a key or a password", () => {
	for (const [said, shown] of [
		["The key is sk-proj-abc123DEF456ghi789 now.", "The key is ••• now."],
		["Your password is hunter22!", "Your password is •••"],
		["password: correcthorse", "password: •••"],
		["token: 9f8a7b6c5d4e3f2a1b0c", "token: •••"],
		["Open https://pi.example.com/x?token=abc123 to see it.", "Open pi.example.com to see it."],
		["Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIx.abc", "Bearer •••"],
	] as const)
		assert.equal(safe(said), shown);
	for (const plain of [
		"The password is wrong.",
		"The VS Code Extension is out, and so is the Token Refresh.",
		"A note on the code: it works.",
		"The token is expired, so sign in again.",
		"Look in packages/notify/service-worker.ts for it.",
		"On branch pi/calm-harbor-2 since 2026-12-25.",
	])
		assert.equal(safe(plain), plain);
});
