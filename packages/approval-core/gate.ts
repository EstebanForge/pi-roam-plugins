// The approval gate, on Pi Roam's native approval request: a gated write tool's call raises a request from the call
// (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or is
// refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. When the call carries a draft the person edited in the card, the edited text is written into the call's
// arguments on approval. A plugin supplies only its policy: which tools are gated and what to ask about them, the
// request kind to raise, the refusal wording and, optionally, an edited-draft mapping and an external state
// fingerprint. The hook reruns on every wake, so the request id and the arguments asked about are memoized in the
// call's task.

import type { JsonObject, RequestId, RequestType } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { type ApprovalInput, MAX_SUMMARY_CHARS } from "./schema.ts";

/** What a person is asked about `name` with `args`: its title, the details and, when the tool has one, a draft. */
export type ApprovalQuestion = {
	readonly tool: string;
	readonly title: string;
	readonly summary: string;
	readonly draft?: string;
	readonly draftLabel?: string;
	readonly field?: string;
};

/** What a plugin supplies to the gate; everything else is the gate's. */
export interface ApprovalGatePolicy {
	/** The plugin's name ("git-me"), for messages. */
	readonly plugin: string;
	/** The memo key of a call's task (`plugin.id("asked")`). */
	readonly asked: string;
	/** The approval request the gate raises. */
	readonly request: Pick<RequestType<ApprovalInput>, "name" | "input">;
	/** Why the request is raised (shown in the Inbox). */
	readonly why: string;
	/** What is refused, in words: "git or GitHub write" → "A person declined this git or GitHub write." */
	readonly noun: string;
	/** After "over the N-character approval card limit. " in the oversized-call refusal. */
	readonly tooLargeHint?: string;
	/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
	questionFor(name: string, args: Record<string, unknown>, cwd: string): ApprovalQuestion | undefined;
	/** `args` with the person's edited draft text written in (default: `{ ...args, text }`). */
	applyEdit?(question: ApprovalQuestion, args: Record<string, unknown>, text: string): Record<string, unknown>;
	/** A fingerprint of the external state the approval is for (repository state); a change refuses the write. */
	stateFingerprint?(name: string, args: Record<string, unknown>, cwd: string): string;
}

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string; readonly state?: string };

/** The session's working folder, where the write tools run. */
async function gateCwd(
	harness: { readonly value: OpenHarness | undefined } | undefined,
	conversationId: string,
	context: never,
): Promise<string> {
	try {
		const open = harness?.value;
		if (open === undefined) return process.cwd();
		const location = await open.location(conversationKey(conversationId as never), context);
		const env = location === undefined ? undefined : await open.env(location, context);
		return env?.cwd ?? process.cwd();
	} catch {
		return process.cwd();
	}
}

/** The gate on a plugin's write tools, with `harness` for the session's working folder. */
export function approvalGate(policy: ApprovalGatePolicy, harness?: { readonly value: OpenHarness | undefined }) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const cwd = await gateCwd(harness, api.conversationId, context as never);
			const question = policy.questionFor(call.name, call.arguments, cwd);
			if (question === undefined) return undefined;
			// The card must show the whole call: an oversized one is refused instead of cut.
			if (question.summary.length > MAX_SUMMARY_CHARS) {
				return {
					block: `${policy.plugin}: the call is ${question.summary.length} characters, over the ${MAX_SUMMARY_CHARS}-character approval card limit. ${policy.tooLargeHint ?? "Split it into smaller calls."}`,
				};
			}
			const state = policy.stateFingerprint?.(call.name, call.arguments, cwd);
			const asked = await api.memo<Asked>(policy.asked, context);
			const args = JSON.stringify(call.arguments);
			if (asked !== undefined && asked.args !== args)
				return { block: "The request changed after a person was asked about it." };
			// The person approved an external state, not only arguments: a change while the call is parked refuses the write.
			if (state !== undefined && asked !== undefined && asked.state !== state)
				return { block: `The repository state changed while waiting for approval (was: ${asked.state}; now: ${state}). Nothing was done; re-run the tool.` };
			const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") {
				const decision = decisionOf(settled.value);
				if (!decision.allow) return { block: refusal(policy, settled.value) };
				if (question.draft !== undefined && decision.text !== undefined && decision.text !== question.draft) {
					const apply = policy.applyEdit ?? ((_question, args, text) => ({ ...args, text }));
					return { arguments: apply(question, call.arguments, decision.text) as JsonObject };
				}
				return undefined;
			}
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			const summary =
				state === undefined
					? question.summary
					: question.summary === ""
						? `state at approval: ${state}`
						: `${question.summary}\n\nstate at approval: ${state}`;
			let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
			try {
				receipt = await raiseAsAgents(
					policy.request,
					{ input: { ...question, summary }, why: policy.why },
					withRequestInvocation(gated, context),
				);
			} catch (error) {
				if (asked === undefined) throw error;
				return { sleep: { signals: [RequestSettled.key(asked.request)] } };
			}
			if (asked === undefined) {
				await api.memo<Asked>(policy.asked, state === undefined ? { request: receipt.request, args } : { request: receipt.request, args, state }, context);
			}
			if (receipt.status !== "open" && receipt.status !== "resolved") return { block: refusal(policy, { status: receipt.status }) };
			return { sleep: { signals: [RequestSettled.key(receipt.request)] } };
		},
	});
}

/** The person's decision: allow, and the edited draft text when they changed it. */
export function decisionOf({ status, result }: Pick<RequestSettledValue, "status" | "result">): {
	readonly allow: boolean;
	readonly text?: string;
} {
	if (status !== "resolved" || typeof result !== "object" || result === null) return { allow: false };
	const record = result as { allow?: unknown; text?: unknown };
	return {
		allow: record.allow === true,
		...(typeof record.text === "string" ? { text: record.text } : {}),
	};
}

/** Whether a settlement says run it: resolved with a yes. */
export function approved(settlement: Pick<RequestSettledValue, "status" | "result">): boolean {
	return decisionOf(settlement).allow;
}

/** What the agent is told when its call won't run. */
function refusal(policy: ApprovalGatePolicy, { status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return `Nobody approved this ${policy.noun} in time.`;
	if (status === "closed") return "The approval request was closed.";
	return `A person declined this ${policy.noun}.`;
}

