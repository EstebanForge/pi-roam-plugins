// The gate on the Asana write tools: a write tool's call raises a request from the call (its card shows under the
// call) and parks until a person answers; the answer wakes the call, which runs or is refused. The shared approval
// core owns the gate loop; this plugin supplies its questions and the edited comment mapping. A comment's text,
// edited in the card, is written into the call's arguments on approval.

import { resolve as resolvePath } from "node:path";
import {
	type ApprovalGatePolicy,
	type ApprovalQuestion,
	approvalGate as sharedApprovalGate,
} from "@estebanforge/pi-roam-approval-core";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { AsanaApproval } from "./contract.ts";
import { asanaPlugin } from "./plugin.ts";

export { approved, decisionOf, MAX_SUMMARY_CHARS } from "@estebanforge/pi-roam-approval-core";
export type { ApprovalQuestion } from "@estebanforge/pi-roam-approval-core";

/** The memo of a call's task holding its `Asked`. */
const ASKED = asanaPlugin.id("asked");

/** The Asana write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = [
	"asana_create_tasks",
	"asana_update_tasks",
	"asana_add_comment",
	"asana_update_comment",
	"asana_set_custom_fields",
	"asana_batch_set_custom_fields",
];

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export function questionFor(name: string, args: Record<string, unknown>, cwd: string = process.cwd()): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const tasks = Array.isArray(args.tasks) ? args.tasks : [];
	const title = (() => {
		switch (name) {
			case "asana_create_tasks":
				return `Create ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
			case "asana_update_tasks":
				return `Update ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
			case "asana_add_comment":
				return `Comment on task ${String(args.task_gid ?? "")}`;
			case "asana_update_comment":
				return `Edit comment ${String(args.story_gid ?? "")}`;
			case "asana_set_custom_fields":
				return `Set custom fields on task ${String(args.task_gid ?? "")}`;
			default:
				return `Set custom fields on ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
		}
	})();
	if (name === "asana_add_comment" || name === "asana_update_comment") {
		const text = typeof args.text === "string" ? args.text : "";
		const images = Array.isArray(args.images) ? args.images.filter((p): p is string => typeof p === "string").map((p) => resolvePath(cwd, p)) : [];
		const details = [
			name === "asana_add_comment" ? `task: ${String(args.task_gid ?? "")}` : `comment: ${String(args.story_gid ?? "")}`,
			args.html === true ? "HTML formatting" : undefined,
			images.length > 0 ? `images: ${images.join(", ")}` : undefined,
		].filter((line): line is string => line !== undefined);
		return {
			tool: name,
			title,
			summary: details.join("\n"),
			draft: text,
			draftLabel: "Comment",
			field: "text",
		};
	}
	const summary = JSON.stringify(args, null, 2);
	return { tool: name, title, summary };
}

/** `args` with the person's edited comment text written into `text`. */
export function applyEdit(args: Record<string, unknown>, text: string): Record<string, unknown> {
	return { ...args, text };
}

/** The gate on the Asana write tools. */
export function approvalGate(harness?: { readonly value: OpenHarness | undefined }) {
	const policy: ApprovalGatePolicy = {
		plugin: "asana-me",
		asked: ASKED,
		request: AsanaApproval,
		why: "The agent wants to write to Asana as you.",
		noun: "Asana write",
		questionFor: (name, args, cwd) => questionFor(name, args, cwd),
		applyEdit: (_question, args, text) => applyEdit(args, text),
	};
	return sharedApprovalGate(policy, harness);
}
