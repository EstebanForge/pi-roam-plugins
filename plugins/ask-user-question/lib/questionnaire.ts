// Pure questionnaire logic ported from rpiv-ask-user-question: limits, runtime validation, answer formatting and the
// answer envelope the model reads. No Pi imports so the rules are testable on their own.

import type { AnswerItem, QuestionnaireAnswer, QuestionnaireInput } from "../contract.ts";

export const MAX_QUESTIONS = 4;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_HEADER_LENGTH = 16;
export const MAX_LABEL_LENGTH = 60;
export const RESERVED_LABELS = ["Other", "Type something.", "Next"] as const;
export const NO_INPUT_PLACEHOLDER = "(no input)";
export const DECLINE_MESSAGE = "User declined to answer questions";
export const ENVELOPE_PREFIX = "User has answered your questions:";
export const ENVELOPE_SUFFIX = "You can now continue with the user's answers in mind.";

export type QuestionnaireError =
	| "no_questions"
	| "too_many_questions"
	| "duplicate_question"
	| "empty_options"
	| "reserved_label"
	| "duplicate_option_label";

export type ValidationResult = { ok: true } | { ok: false; error: QuestionnaireError; message: string };

/** Runtime validation beyond the parameter schema: the upstream guards and their messages. */
export function validateQuestionnaire(input: QuestionnaireInput): ValidationResult {
	if (input.questions.length === 0) return { ok: false, error: "no_questions", message: "Error: At least one question is required" };
	if (input.questions.length > MAX_QUESTIONS) {
		return { ok: false, error: "too_many_questions", message: `Error: At most ${MAX_QUESTIONS} questions are allowed per invocation` };
	}
	const seenQuestions = new Set<string>();
	for (const q of input.questions) {
		if (seenQuestions.has(q.question)) {
			return { ok: false, error: "duplicate_question", message: "Error: Question text must be unique within an invocation" };
		}
		seenQuestions.add(q.question);
	}
	for (const q of input.questions) {
		if (q.options.length < MIN_OPTIONS) {
			return { ok: false, error: "empty_options", message: `Error: Each question requires at least ${MIN_OPTIONS} options` };
		}
		const seenLabels = new Set<string>();
		for (const o of q.options) {
			if ((RESERVED_LABELS as readonly string[]).includes(o.label)) {
				return { ok: false, error: "reserved_label", message: `Error: Option label is reserved (${RESERVED_LABELS.join(", ")})` };
			}
			if (seenLabels.has(o.label)) {
				return { ok: false, error: "duplicate_option_label", message: "Error: Option labels must be unique within a question" };
			}
			seenLabels.add(o.label);
		}
	}
	return { ok: true };
}

/** The answer's scalar text: the chosen labels and custom text, or the placeholder when empty. */
export function formatAnswerScalar(answer: AnswerItem): string {
	switch (answer.kind) {
		case "multi": {
			const values = [...(answer.selected ?? [])];
			if (typeof answer.answer === "string" && answer.answer.length > 0) values.push(answer.answer);
			return values.length > 0 ? values.join(", ") : NO_INPUT_PLACEHOLDER;
		}
		case "custom":
			return typeof answer.answer === "string" && answer.answer.length > 0 ? answer.answer : NO_INPUT_PLACEHOLDER;
		case "option":
			return typeof answer.answer === "string" ? answer.answer : NO_INPUT_PLACEHOLDER;
	}
}

function answerSegment(answer: AnswerItem): string {
	const parts: string[] = [`"${answer.question}"="${formatAnswerScalar(answer)}"`];
	if (typeof answer.preview === "string" && answer.preview.length > 0) parts.push(`selected preview: ${answer.preview}`);
	if (typeof answer.notes === "string" && answer.notes.length > 0) parts.push(`user notes: ${answer.notes}`);
	return `${parts.join(". ")}.`;
}

export type Envelope = { readonly text: string; readonly details: Record<string, unknown> };

/** The decline result: the canonical decline text, with the reason kept in the details. */
export function declineEnvelope(reason: string, details: Record<string, unknown> = {}): Envelope {
	return { text: DECLINE_MESSAGE, details: { answers: [], cancelled: true, reason, ...details } };
}

/** The envelope for a settled answer: answers, unanswered questions and the global note, as upstream builds it. */
export function buildEnvelope(result: QuestionnaireAnswer, input: QuestionnaireInput): Envelope {
	if (result.cancelled) {
		return {
			text: DECLINE_MESSAGE,
			details: {
				answers: result.answers,
				cancelled: true,
				...(typeof result.globalNote === "string" && result.globalNote.length > 0 ? { globalNote: result.globalNote } : {}),
			},
		};
	}
	const segments: string[] = [];
	const unanswered: number[] = [];
	for (let i = 0; i < input.questions.length; i++) {
		const answer = result.answers.find((a) => a.questionIndex === i);
		if (answer !== undefined) segments.push(answerSegment(answer));
		else unanswered.push(i);
	}
	const hasGlobalNote = typeof result.globalNote === "string" && result.globalNote.length > 0;
	if (segments.length === 0 && !hasGlobalNote) {
		return { text: DECLINE_MESSAGE, details: { answers: result.answers, cancelled: true } };
	}
	if (unanswered.length > 0) {
		segments.push(`unanswered: ${unanswered.map((i) => `"${input.questions[i]?.question ?? ""}"`).join(", ")}.`);
	}
	if (hasGlobalNote) segments.push(`global note: ${result.globalNote}.`);
	const details: Record<string, unknown> = unanswered.length > 0 ? { ...result, unanswered } : { ...result };
	return { text: `${ENVELOPE_PREFIX} ${segments.join(" ")} ${ENVELOPE_SUFFIX}`, details };
}
