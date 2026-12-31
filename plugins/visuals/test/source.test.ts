// What a block is and what a press says.
import assert from "node:assert/strict";
import { it } from "node:test";
import { createParser } from "@openuidev/lang-core";
import { library } from "../openui/own.ts";
import { PROMPT } from "../openui/prompt.ts";
import { choiceIn, fieldsOf, inPi, kindOf, replyIn, saidBy, webAddress } from "../source.ts";
import { ANSWERS } from "./answers.ts";

it("tells a drawing from code, also while its first line is written", () => {
	assert.equal(kindOf("root = Col([a])\na = Divider()", false), "drawing");
	assert.equal(kindOf("root = Card([a])", false), "code", "from before this library");
	assert.equal(kindOf("roo", true), "maybe");
	assert.equal(kindOf("", true), "maybe");
	assert.equal(kindOf("roo", false), "code");
	assert.equal(kindOf("root = 3", true), "code");
	assert.equal(kindOf("const root = Col()", false), "code");
});

it("says a press and its form in words", () => {
	assert.equal(saidBy("Go on", []), "Go on");
	const code = `root = Col([other, form])
other = Form([Input($zip, "Zip")])
form = Form([RadioGroup($format, [{value: "pdf", label: "PDF"}], "File format"), Row([Checkbox($refunds, "Refunds"), Checkbox($old, "Old ones")]), Slider($howMany, 1, 9), Input($empty, "Empty"), Input(null, "Loose"), Button("Build it")])
$format = "pdf"
$howMany = 3`;
	const { root, stateDeclarations } = createParser(library.toJSONSchema(), library.root).parse(code);
	const state = { ...stateDeclarations, $refunds: true, $old: false, $zip: "1", form: { Loose: { value: "x" } } };
	assert.equal(
		saidBy("Build it", fieldsOf(root, "form", state)),
		"Build it\n\n- File format: PDF\n- Refunds: yes\n- Old ones: no\n- How many: 3\n- Loose: x",
	);
});

it("opens the web's addresses alone", () => {
	assert.equal(webAddress("https://pi.dev/"), "https://pi.dev/");
	for (const url of ["javascript:alert(1)", "file:///etc/hosts", "nothing", 3])
		assert.equal(webAddress(url), undefined);
});

it("shows the agent only what can be drawn whole", () => {
	const parser = createParser(library.toJSONSchema(), library.root);
	const blocks = [...`${PROMPT}\n${ANSWERS.join("\n")}`.matchAll(/```openui-lang\n([\s\S]*?)\n```/g)];
	assert.equal(blocks.length, 3 + ANSWERS.length);
	for (const [example, code = ""] of blocks) {
		const { root, meta } = parser.parse(code);
		assert.ok(root !== null, example);
		assert.deepEqual([meta.errors, meta.unresolved, meta.orphaned], [[], [], []], example);
	}
});

it("knows a form's reply by the words of the message", () => {
	const form = `root = Col([f, Ask(["Something else"])])
f = Form([RadioGroup($format, ["PDF"], "File format"), TextArea($note, "Note"), Slider($howMany, 1, 9), Button("Build it"), Button("You decide", null, "outline")])`;
	const said = saidBy("Build it", [
		["File format", "PDF"],
		["Note", "Short\nand plain"],
		["How many", 3],
	]);
	assert.deepEqual(replyIn(form, said), {
		said: "Build it",
		fields: [
			["File format", "PDF"],
			["Note", "Short\nand plain"],
			["How many", "3"],
		],
	});
	assert.deepEqual(replyIn(form, "You decide"), { said: "You decide", fields: [] });
	assert.equal(replyIn(form, "Something else"), undefined);
	assert.equal(replyIn(form, "Build it all again, please"), undefined);
	assert.equal(replyIn('root = Col([Ask(["Build it"])])', "Build it"), undefined);
});

it("knows the choice a message makes", () => {
	const code = `root = Col([c])
c = Choices(["Setup"], [a, b], "Go with")
a = Choice("SQLite", "My pick", ["None"])
b = Choice("SQLite 4", "Not out", ["None"])`;
	assert.equal(choiceIn(code, "Go with SQLite"), "Go with SQLite");
	assert.equal(choiceIn(code, "Go with SQLite 4"), "Go with SQLite 4");
	assert.equal(choiceIn(code, "I'd like SQLite"), undefined);
	assert.equal(choiceIn(code, "Go with SQLite, but on a server"), undefined);
	assert.equal(choiceIn('root = Col([Ask(["Use SQLite"])])', "Use SQLite"), undefined);
});

it("opens what is in Pi by its ids, and nothing else that way", () => {
	assert.deepEqual(inPi("pi:01a2-b/01a2-c"), { workspace: "01a2-b", thing: "01a2-c" });
	assert.deepEqual(inPi("pi:01a2-b"), { workspace: "01a2-b", thing: undefined });
	for (const url of ["pi:", "pi:a/b/c", "pi:../x", "https://pi.dev/", 3]) assert.equal(inPi(url), undefined);
});
