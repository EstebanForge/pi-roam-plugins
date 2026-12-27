// The gate on the Slack write tools: a write tool's call raises a request from the call (its card shows under the
// call) and parks until a person answers; the answer wakes the call, which runs or is refused. The shared approval
// core owns the gate loop; this plugin supplies its questions and the edited message mapping. A call whose arguments
// changed since it was asked about is refused: an approval is for what the person read.

import { resolve as resolvePath } from "node:path";
import {
	type ApprovalGatePolicy,
	type ApprovalQuestion,
	approvalGate as sharedApprovalGate,
} from "@estebanforge/pi-roam-approval-core";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SlackApproval } from "./contract.ts";
import { slackPlugin } from "./plugin.ts";

export { approved, decisionOf, MAX_SUMMARY_CHARS } from "@estebanforge/pi-roam-approval-core";
export type { ApprovalQuestion } from "@estebanforge/pi-roam-approval-core";

/** The memo of a call's task holding its `Asked`. */
const ASKED = slackPlugin.id("asked");

/** The Slack write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = ["slack_post_message", "slack_update_message", "slack_delete_message"];

/** What Slack renders for `args.blocks`, shown on the card: the JSON string as given. */
function blocksShown(blocks: unknown): string | undefined {
	if (blocks === undefined) return undefined;
	const json = typeof blocks === "string" ? blocks : JSON.stringify(blocks);
	return `blocks:\n${json}`;
}

/** What the delete card says: the target and that the delete cannot be undone. */
function summarizeDeleteMessage(args: { channel: string; ts: string }): string {
	return `channel: ${args.channel}  |  ts: ${args.ts}\n\nSlack deletes are permanent and cannot be undone.`;
}

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export function questionFor(name: string, args: Record<string, unknown>, cwd: string = process.cwd()): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const text = typeof args.text === "string" ? args.text : "";
	if (name === "slack_post_message") {
		const channel = typeof args.channel === "string" ? args.channel : undefined;
		const toUser = typeof args.to_user === "string" ? args.to_user : undefined;
		const threadTs = typeof args.thread_ts === "string" ? args.thread_ts : undefined;
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string").map((p) => resolvePath(cwd, p)) : [];
		const blocks = blocksShown(args.blocks);
		const details = [
			`to: ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			threadTs ? `thread: ${threadTs}` : undefined,
			images.length > 0 ? `images: ${images.join(", ")}` : undefined,
			blocks,
		].filter((line): line is string => line !== undefined);
		return {
			tool: name,
			title: `Send message to ${toUser ? `@${toUser}` : (channel ?? "(no target)")}`,
			summary: details.join("\n"),
			// With blocks the visible message is the blocks, not the text: the fallback text is not the thing to edit.
			...(blocks === undefined ? { draft: text, draftLabel: "Message", field: "text" } : {}),
		};
	}
	if (name === "slack_update_message") {
		const channel = typeof args.channel === "string" ? args.channel : "";
		const ts = typeof args.ts === "string" ? args.ts : "";
		const blocks = blocksShown(args.blocks);
		return {
			tool: name,
			title: `Edit message ${ts} in ${channel}`,
			summary: [`channel: ${channel}`, `message: ${ts}`, blocks].filter((line): line is string => line !== undefined).join("\n"),
			...(blocks === undefined ? { draft: text, draftLabel: "Message", field: "text" } : {}),
		};
	}
	const channel = typeof args.channel === "string" ? args.channel : "";
	const ts = typeof args.ts === "string" ? args.ts : "";
	return { tool: name, title: `Delete message ${ts} in ${channel}`, summary: summarizeDeleteMessage({ channel, ts }) };
}

/** `args` with the person's edited message text written into `text`. */
export function applyEdit(args: Record<string, unknown>, text: string): Record<string, unknown> {
	return { ...args, text };
}

/** The gate on the Slack write tools. */
export function approvalGate(harness?: { readonly value: OpenHarness | undefined }) {
	const policy: ApprovalGatePolicy = {
		plugin: "slack-me",
		asked: ASKED,
		request: SlackApproval,
		why: "The agent wants to write to Slack as you.",
		noun: "Slack write",
		tooLargeHint: "Shorten the message or split it.",
		questionFor: (name, args, cwd) => questionFor(name, args, cwd),
		applyEdit: (_question, args, text) => applyEdit(args, text),
	};
	return sharedApprovalGate(policy, harness);
}

