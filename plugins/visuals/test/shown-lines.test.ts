// Which lines of an answer show a file, and why one can't be.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fullPathOf, kindOfFile, lineOf, reasonOf, refused } from "../shown.ts";

it("takes a line that says what is to be seen and where, or where alone", () => {
	assert.deepEqual(lineOf("After: ", "/work/after.png", ""), {
		said: "After",
		path: "/work/after.png",
		kind: "picture",
	});
	assert.deepEqual(lineOf("", "shots/pay.MP4", "."), { said: "", path: "shots/pay.MP4", kind: "film" });
	assert.equal(lineOf("Paying, in two taps：", "a b/pay.webm", " ")?.said, "Paying, in two taps");
});

it("leaves every other line as it is written", () => {
	for (const [before, path, after] of [
		["I changed ", "logo.png", ""],
		["The logo: ", "logo.png", " and more"],
		["The logo: ", "logo.svg", ""],
		["The page: ", "index.html", ""],
		["From the web: ", "https://example.com/a.png", ""],
		["A share: ", "//host/a.png", ""],
		["Home: ", "~/a.png", ""],
		["All: ", "shots/*.png", ""],
		["Hidden: ", ".secret.png", ""],
		[`${"long ".repeat(50)}: `, "a.png", ""],
	] as const)
		assert.equal(lineOf(before, path, after), undefined, before + path);
	assert.equal(kindOfFile("/work/.ssh/id_rsa"), undefined);
	assert.equal(kindOfFile("png"), undefined);
});

it("finds a file from where the conversation works", () => {
	assert.equal(fullPathOf("shots/a.png", "/work"), "/work/shots/a.png");
	assert.equal(fullPathOf("/tmp/../a.png", "/work"), "/a.png");
});

it("says why one isn't shown", () => {
	const file = { path: "/work/a.png", kind: "file", size: 10 };
	assert.equal(refused("picture", file), undefined);
	assert.equal(refused("picture", { ...file, size: 20_000_001 }), "large");
	assert.equal(refused("picture", { ...file, kind: "directory" }), "unshown");
	// A link that leads to something else than it is named.
	assert.equal(refused("picture", { ...file, path: "/work/key.pem" }), "unshown");
	assert.deepEqual(["notFound", "outsideFolders", undefined].map(reasonOf), ["gone", "denied", "away"]);
});
