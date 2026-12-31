import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildEnvelope, declineEnvelope, formatAnswerScalar, validateQuestionnaire } from "../lib/questionnaire.ts";
import { AskUserQuestion, type QuestionnaireInput } from "../contract.ts";

const input: QuestionnaireInput = {
	questions: [
		{
			question: "Which library?",
			header: "Library",
			options: [
				{ label: "Zod", description: "Schema validation" },
				{ label: "Valibot", description: "Smaller bundle", preview: "import * as v from 'valibot'" },
			],
		},
	],
};

describe("ask-user-question", () => {
	it("describes the request by question count, not by repeating the first question", () => {
		assert.equal(AskUserQuestion.describeInput(input), "1 question");
		assert.equal(
			AskUserQuestion.describeInput({ questions: [input.questions[0]!, { ...input.questions[0]!, question: "Which runtime?", header: "Runtime" }] }),
			"2 questions",
		);
		assert.equal(AskUserQuestion.describeInput(input).includes("Which library?"), false);
	});

	it("validates the upstream limits", () => {
		assert.equal(validateQuestionnaire(input).ok, true);
		assert.deepEqual(validateQuestionnaire({ questions: [] }), { ok: false, error: "no_questions", message: "Error: At least one question is required" });
		const dup = validateQuestionnaire({ questions: [input.questions[0]!, input.questions[0]!] });
		assert.equal(dup.ok, false);
		if (!dup.ok) assert.equal(dup.error, "duplicate_question");
		const reserved = validateQuestionnaire({
			questions: [{ ...input.questions[0]!, options: [{ label: "Other", description: "" }, { label: "B", description: "" }] }],
		});
		assert.equal(reserved.ok, false);
		if (!reserved.ok) assert.equal(reserved.error, "reserved_label");
		const few = validateQuestionnaire({ questions: [{ ...input.questions[0]!, options: [{ label: "A", description: "" }] }] });
		assert.equal(few.ok, false);
		if (!few.ok) assert.equal(few.error, "empty_options");
		const duplicateLabel = validateQuestionnaire({
			questions: [{ ...input.questions[0]!, options: [{ label: "A", description: "" }, { label: "A", description: "" }] }],
		});
		assert.equal(duplicateLabel.ok, false);
		if (!duplicateLabel.ok) assert.equal(duplicateLabel.error, "duplicate_option_label");
	});

	it("formats answers and builds the envelope", () => {
		assert.equal(formatAnswerScalar({ questionIndex: 0, question: "q", kind: "multi", answer: "extra", selected: ["A", "B"] }), "A, B, extra");
		assert.equal(formatAnswerScalar({ questionIndex: 0, question: "q", kind: "custom", answer: "" }), "(no input)");
		const envelope = buildEnvelope(
			{
				answers: [{ questionIndex: 0, question: "Which library?", kind: "option", answer: "Valibot", preview: "import * as v from 'valibot'", notes: "small is good" }],
				cancelled: false,
				globalNote: "ship it",
			},
			input,
		);
		assert.equal(
			envelope.text,
			"User has answered your questions: \"Which library?\"=\"Valibot\". selected preview: import * as v from 'valibot'. user notes: small is good. global note: ship it. You can now continue with the user's answers in mind.",
		);
	});

	it("names unanswered questions and collapses an empty submit to the decline", () => {
		const two: QuestionnaireInput = { questions: [input.questions[0]!, { ...input.questions[0]!, question: "Which runtime?", header: "Runtime" }] };
		const partial = buildEnvelope({ answers: [{ questionIndex: 0, question: "Which library?", kind: "option", answer: "Zod" }], cancelled: false }, two);
		assert.ok(partial.text.includes('unanswered: "Which runtime?".'));
		assert.deepEqual(partial.details.unanswered, [1]);
		const empty = buildEnvelope({ answers: [], cancelled: false }, two);
		assert.equal(empty.text, "User declined to answer questions");
		assert.equal(declineEnvelope("x").text, "User declined to answer questions");
	});
});
