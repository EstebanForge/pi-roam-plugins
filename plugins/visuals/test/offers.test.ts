// What a drawn answer offers, without a session.
import assert from "node:assert/strict";
import { it } from "node:test";
import { AnswerOffers as Theirs } from "../../replies/contract.worker.ts";
import { AnswerOffers, offeredIn } from "../offers.ts";
import { ANSWERS } from "./answers.ts";

const drawn = (code: string) => `Here.\n\n\`\`\`openui-lang\n${code}\n\`\`\`\n\nAnd more.`;

it("tells Replies by the registry it declares", () => {
	assert.deepEqual(AnswerOffers, Theirs);
	// Held by the types, both ways: a changed shape doesn't pass the check.
	const [ours, theirs]: [Theirs, AnswerOffers] = [{ offers: () => undefined }, { offers: () => undefined }];
	const _same: [AnswerOffers, Theirs] = [ours, theirs];
});

it("reads every step the example answers bring", () => {
	assert.deepEqual(
		ANSWERS.map((answer) => offeredIn(answer)?.steps.length),
		[1, 0, 0, 3, 2, 0, 0],
	);
});

it("leaves next steps it can't read in the drawing", () => {
	const none = { steps: [], asks: false };
	assert.deepEqual(offeredIn(drawn('root = Col([Ask(["One"]), Ask(@Each(rows, "r", r.name))])')), none);
	assert.deepEqual(offeredIn(drawn("root = Col([Ask(steps)])\nsteps = rows.name")), none);
	assert.deepEqual(offeredIn(drawn('root = Col([Ask(["One", "Two " + n])])')), none);
});

it("reads a drawing whatever its block is called", () => {
	const answer = 'Here.\n\n```\nroot = Col([Ask(["One"])])\n```\n\n```ts\nAsk(["Two"])\n```';
	assert.deepEqual(offeredIn(answer), { steps: ["One"], asks: false });
});

it("reads the next steps an answer brings", () => {
	assert.deepEqual(offeredIn(drawn('root = Col([Ask(["Commit it", "Say \\"hi\\"", "Commit it"])])')), {
		steps: ["Commit it", 'Say "hi"'],
		asks: false,
	});
	assert.deepEqual(offeredIn(drawn('root = Col([next])\nnext = Ask(steps)\nsteps = ["One", "Two"]')), {
		steps: ["One", "Two"],
		asks: false,
	});
});

it("knows an answer that waits for the person", () => {
	assert.deepEqual(offeredIn(drawn("root = Col([Form([b])])")), { steps: [], asks: true });
	assert.deepEqual(offeredIn(drawn('root = Col([Choices(["A"], [c]), Ask(["Why?"])])')), {
		steps: ["Why?"],
		asks: true,
	});
	assert.deepEqual(offeredIn(drawn('root = Col([Text("A Form(s) and Ask([])")])')), {
		steps: [],
		asks: false,
	});
});

it("leaves an answer in words to the model", () => {
	assert.equal(offeredIn("Shall I commit it?\n\n```ts\nForm(1)\n```"), undefined);
});
