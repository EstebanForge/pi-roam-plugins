// The ask-user-question request: a questionnaire raised from the ask_user_question tool call, answered by a person in
// the session on its card (or in the Inbox). The answer carries the chosen options, custom text, notes and the global
// note; the tool turns it into the answer envelope the model reads.

import { arr, bool, int, obj, oneOf, opt, participant, str, unknown, type Static } from "@earendil-works/pi-roam/v1";
import { askUserQuestionPlugin } from "./plugin.ts";

const OptionInput = obj({
	label: str({ max: 60 }),
	description: str(),
	preview: opt(str()),
});

const QuestionInput = obj({
	question: str(),
	header: str({ max: 16 }),
	options: arr(OptionInput),
	multiSelect: opt(bool()),
});

const QuestionnaireInput = obj({ questions: arr(QuestionInput) });

const AnswerItem = obj({
	questionIndex: int(),
	question: str(),
	kind: oneOf("option", "custom", "multi"),
	// Option label, custom text, or null (an empty custom answer); `unknown` because the schema has no nullable string.
	answer: unknown(),
	selected: opt(arr(str())),
	notes: opt(str()),
	preview: opt(str()),
});

const QuestionnaireAnswer = obj({
	answers: arr(AnswerItem),
	cancelled: bool(),
	globalNote: opt(str()),
	unanswered: opt(arr(int())),
});

export type QuestionInput = Static<typeof QuestionInput>;
export type OptionInput = Static<typeof OptionInput>;
export type QuestionnaireInput = Static<typeof QuestionnaireInput>;
export type AnswerItem = Static<typeof AnswerItem>;
export type QuestionnaireAnswer = Static<typeof QuestionnaireAnswer>;

export const AskUserQuestion = askUserQuestionPlugin.request("question", {
	version: 1,
	input: QuestionnaireInput,
	answer: QuestionnaireAnswer,
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: "Answer the agent's questions",
	// The card heading under the title: a count, not the first question, because the questionnaire form below already
	// shows each question (repeating the first one read twice on every single-question card).
	describe: ({ questions }) => (questions.length === 1 ? "1 question" : `${questions.length} questions`),
	waiting: "Waiting for a person to answer the agent's questions",
});
