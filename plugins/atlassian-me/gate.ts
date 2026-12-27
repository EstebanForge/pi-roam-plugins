// The gate on the Atlassian write tools: a write tool's call raises a request from the call (its card shows under the
// call) and parks until a person answers; the answer wakes the call, which runs or is refused. The shared approval
// core owns the gate loop; this plugin supplies its questions and the request it raises. A call whose arguments
// changed since it was asked about is refused.

import {
	type ApprovalGatePolicy,
	type ApprovalQuestion,
	approvalGate as sharedApprovalGate,
} from "@estebanforge/pi-roam-approval-core";
import { AtlassianApproval } from "./contract.ts";
import { atlassianPlugin } from "./plugin.ts";

export { approved, decisionOf, MAX_SUMMARY_CHARS } from "@estebanforge/pi-roam-approval-core";
export type { ApprovalQuestion } from "@estebanforge/pi-roam-approval-core";

/** The memo of a call's task holding its `Asked`. */
const ASKED = atlassianPlugin.id("asked");

/** The Atlassian write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = [
	"jira_create_issue",
	"jira_update_issue",
	"jira_delete_issue",
	"jira_transition_issue",
	"jira_add_comment",
	"jira_add_worklog",
	"jira_create_issue_link",
	"jira_remove_issue_link",
	"jira_create_version",
	"jira_batch_create_issues",
	"jira_batch_create_versions",
	"jira_create_board",
	"jira_update_board",
	"jira_delete_board",
	"jira_create_sprint",
	"jira_update_sprint",
	"jira_delete_sprint",
	"jira_move_issues_to_sprint",
	"jira_rank_backlog_issues",
	"jira_link_to_epic",
	"confluence_create_page",
	"confluence_update_page",
	"confluence_delete_page",
	"confluence_add_label",
	"confluence_add_comment",
];

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export function questionFor(name: string, args: Record<string, unknown>): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const summary = JSON.stringify(args, null, 2) ?? "{}";
	return { tool: name, title: name.replaceAll("_", " "), summary };
}

/** The gate on the Atlassian write tools. */
export function approvalGate() {
	const policy: ApprovalGatePolicy = {
		plugin: "atlassian-me",
		asked: ASKED,
		request: AtlassianApproval,
		why: "The agent wants to write to Jira or Confluence as you.",
		noun: "Atlassian write",
		tooLargeHint: "Shorten the content or split it.",
		questionFor: (name, args) => questionFor(name, args),
	};
	return sharedApprovalGate(policy);
}
