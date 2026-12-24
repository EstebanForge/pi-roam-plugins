// The ask_user_question tool: a structured questionnaire (1-4 questions, 2-4 options each, custom text, notes) put
// to a person through the AskUserQuestion request. The gate raises the request and parks the call; this tool reads
// the settlement and returns the answer envelope.

import { arr, bool, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import type { QuestionnaireAnswer, QuestionnaireInput } from "./contract.ts";
import { ASKED, type Asked } from "./gate.ts";
import { buildEnvelope, declineEnvelope, validateQuestionnaire } from "./lib/questionnaire.ts";
import { RequestSettled } from "@earendil-works/pi-roam/v1/worker";

function result(text: string, details: Record<string, unknown>) {
	return { output: [{ type: "text" as const, text }], details: details as never };
}

export function askUserQuestionTools() {
	return [
		defineTool({
			name: "ask_user_question",
			direct: true,
			description:
				"Ask the person structured questions when you would otherwise guess: 1-4 questions, each with 2-4 written-out options and descriptions, plus a 'Type something.' row the person can answer in their own words. The person answers on a card under the call; the call parks until they answer or decline. Use for decisions with real trade-offs (which approach, which library, which scope); do not use it for trivia you can read from the workspace. An option's preview (single-select only) shows markdown beside the options. Do not author 'Other', 'Type something.' or 'Next' as option labels; they are reserved.",
			parameters: obj({
				questions: arr(
					obj({
						question: str({ description: "The complete question, clear and specific, ending with a question mark." }),
						header: str({ max: 16, description: "Short chip label, max 16 characters (for example: Auth method, Library, Approach)." }),
						options: arr(
							obj({
								label: str({ max: 60, description: "Option label, 1-5 words, max 60 characters." }),
								description: str({ description: "What this option means or what happens if chosen; the trade-off." }),
								preview: opt(str({ description: "Optional markdown preview shown next to the options (single-select only)." })),
							}),
						),
						multiSelect: opt(bool({ description: "Allow selecting several options (default false)." })),
					}),
				),
			}),
			execute: async (args, api, context) => {
				const input = args as unknown as QuestionnaireInput;
				const validation = validateQuestionnaire(input);
				if (!validation.ok) {
					const envelope = declineEnvelope(validation.message);
					return result(envelope.text, { ...envelope.details, error: validation.error });
				}
				const asked = await api.memo<Asked>(ASKED, context);
				if (asked === undefined) {
					const envelope = declineEnvelope("No questionnaire request was raised for this call.");
					return result(envelope.text, { ...envelope.details, error: "no_request" });
				}
				const settled = await api.readSignal(RequestSettled, asked.request, context);
				if (settled?.kind !== "value") {
					const envelope = declineEnvelope("Nobody answered the questionnaire in time.");
					return result(envelope.text, { ...envelope.details, error: "expired" });
				}
				const value = settled.value;
				if (value.status !== "resolved" || typeof value.result !== "object" || value.result === null) {
					const envelope = declineEnvelope(value.status === "declined" ? "A person declined the questionnaire." : `The questionnaire was ${value.status}.`);
					return result(envelope.text, { ...envelope.details, error: value.status });
				}
				const answer = value.result as unknown as QuestionnaireAnswer;
				if (!Array.isArray(answer.answers)) {
					const envelope = declineEnvelope("The questionnaire answer had no answers.");
					return result(envelope.text, { ...envelope.details, error: "bad_answer" });
				}
				const envelope = buildEnvelope(answer, input);
				return result(envelope.text, envelope.details);
			},
		}),
	];
}
