// The gate on ask_user_question, on Pi Roam's native request: a valid questionnaire raises a request from the call
// and parks until a person answers; the answer wakes the call, whose execute reads the settlement from the task memo
// and returns the envelope. An invalid questionnaire raises nothing (execute returns its validation error). The hook
// reruns on every wake, so the request id and the arguments asked about are memoized in the call's task.

import type { RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { AskUserQuestion, type QuestionnaireInput } from "./contract.ts";
import { validateQuestionnaire } from "./lib/questionnaire.ts";
import { askUserQuestionPlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
export type Asked = { readonly request: RequestId; readonly args: string };

/** The memo of a call's task holding its `Asked`. */
export const ASKED = askUserQuestionPlugin.id("asked");

/** The gate on the ask_user_question tool: one beforeTool hook, as the harness iterates extensions' hooks. */
export function questionGate() {
	return [
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (call.name !== "ask_user_question") return undefined;
				const input = call.arguments as unknown as QuestionnaireInput;
				if (input === null || typeof input !== "object" || !Array.isArray(input.questions)) return undefined;
				const questions = input.questions.map((q) => ({ ...q, options: Array.isArray(q.options) ? q.options : [] }));
				if (!validateQuestionnaire({ questions }).ok) return undefined;
				const asked = await api.memo<Asked>(ASKED, context);
				const args = JSON.stringify(call.arguments);
				if (asked !== undefined && asked.args !== args) return { block: "The questionnaire changed after a person was asked about it." };
				const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
				if (settled?.kind === "value") return undefined;
				const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
				let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
				try {
					receipt = await raiseAsAgents(
						AskUserQuestion,
						{ input: { questions } as never, why: "The agent needs your answer before it continues." },
						withRequestInvocation(gated, context),
					);
				} catch (error) {
					if (asked === undefined) throw error;
					return { sleep: { signals: [RequestSettled.key(asked.request)] } };
				}
				if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, args }, context);
				if (receipt.status !== "open" && receipt.status !== "resolved") return undefined;
				return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
			},
		}),
	];
}
