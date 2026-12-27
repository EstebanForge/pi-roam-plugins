// The gate on the git-me write tools: a write tool's call raises a request from the call (its card shows under the
// call) and parks until a person answers; the answer wakes the call, which runs or is refused. The shared approval
// core owns the gate loop; this plugin supplies its questions, its edited-draft mapping and the repository state
// fingerprint the approval is for (staged content, branch or repository root). It also blocks shell `git commit` at
// the bash boundary.

import { resolve as resolvePath } from "node:path";
import { type ApprovalGatePolicy, type ApprovalQuestion, approvalGate as sharedApprovalGate } from "@estebanforge/pi-roam-approval-core";
import { hook, ToolTask } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { GitMeApproval } from "./contract.ts";
import { shellCommitBlocker } from "./lib/deny.ts";
import { formatCommitMessage } from "./lib/format.ts";
import { gitCurrentBranch, gitToplevel, stagedDiffDigest } from "./lib/git.ts";
import { gitMePlugin } from "./plugin.ts";

export { approved, decisionOf } from "@estebanforge/pi-roam-approval-core";
export type { ApprovalQuestion } from "@estebanforge/pi-roam-approval-core";

/** The memo of a call's task holding its `Asked`. */
const ASKED = gitMePlugin.id("asked");

/** The git-me write tools the gate covers. */
export const WRITE_TOOLS: readonly string[] = [
	"git_commit",
	"git_pr_upsert",
	"git_pr_comment",
	"git_pr_review",
	"git_pr_comment_edit",
	"git_issue_comment",
	"git_issue_comment_edit",
	"git_issue_create",
	"git_discussion_create",
	"git_discussion_comment",
];

const TITLES: Readonly<Record<string, string>> = {
	git_commit: "Commit staged changes",
	git_pr_upsert: "Open or update the pull request",
	git_pr_comment: "Post a pull request comment",
	git_pr_review: "Post a pull request review",
	git_pr_comment_edit: "Edit your pull request comment",
	git_issue_comment: "Post an issue comment",
	git_issue_comment_edit: "Edit your issue comment",
	git_issue_create: "Open an issue",
	git_discussion_create: "Start a discussion",
	git_discussion_comment: "Post a discussion comment",
};

/** Which argument a draft edits: the commit message (`subject` + `body`), the PR title and body, or a body/text. */
export type DraftField = "commit" | "pr" | "body" | "text";

/** The details shown above the draft: the call's other arguments, as readable lines. */
function detailsOf(args: Record<string, unknown>, omit: readonly string[]): string {
	const shown: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(args)) {
		if (omit.includes(key) || value === undefined) continue;
		shown[key] = value;
	}
	return Object.keys(shown).length === 0 ? "" : JSON.stringify(shown, null, 2);
}

/** What a person is asked about `name` with `args`; `undefined`: not a gated write tool. */
export function questionFor(name: string, args: Record<string, unknown>): ApprovalQuestion | undefined {
	if (!WRITE_TOOLS.includes(name)) return undefined;
	const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : undefined);
	const base = { tool: name, title: TITLES[name] ?? name };
	if (name === "git_commit") {
		const draft = formatCommitMessage(text("subject") ?? "", text("body"));
		return {
			...base,
			summary: detailsOf(args, ["subject", "body"]),
			draft,
			draftLabel: "Commit message",
			field: "commit",
		};
	}
	if (name === "git_pr_upsert") {
		const title = text("title") ?? "";
		const body = text("body") ?? "";
		return {
			...base,
			summary: detailsOf(args, ["title", "body"]),
			draft: body === "" ? title : `${title}\n\n${body}`,
			draftLabel: "Pull request title and body",
			field: "pr",
		};
	}
	const body = text("body") ?? text("text") ?? "";
	return {
		...base,
		summary: detailsOf(args, ["body", "text"]),
		draft: body,
		draftLabel: name === "git_pr_review" ? "Review body" : "Comment body",
		field: "body",
	};
}

/** `args` with the person's edited `text` written into the field the draft edits. */
export function applyEdit(question: ApprovalQuestion, args: Record<string, unknown>, text: string): Record<string, unknown> {
	switch (question.field) {
		case "commit": {
			const lines = text.split("\n");
			const subject = (lines[0] ?? "").trim();
			const body = lines.slice(1).join("\n").replace(/^\s*\n/, "").trimEnd();
			return { ...args, subject, body };
		}
		case "pr": {
			const index = text.indexOf("\n");
			const title = (index === -1 ? text : text.slice(0, index)).trim();
			const body = index === -1 ? "" : text.slice(index + 1).replace(/^\s*\n/, "").trimEnd();
			return { ...args, title, body };
		}
		case "text":
			return { ...args, text };
		default:
			return { ...args, body: text };
	}
}

const PR_WRITE_TOOLS = new Set(["git_pr_upsert", "git_pr_comment", "git_pr_review", "git_pr_comment_edit"]);

/** A fingerprint of the repository state the approval is for: staged content, branch, or repository root. */
export function stateFingerprint(name: string, args: Record<string, unknown>, cwd: string): string {
	const toolCwd = typeof args.cwd === "string" && args.cwd !== "" ? resolvePath(cwd, args.cwd) : cwd;
	try {
		if (name === "git_commit") return `staged ${stagedDiffDigest(toolCwd) ?? "unknown"}`;
		if (PR_WRITE_TOOLS.has(name)) return `branch ${gitCurrentBranch(toolCwd)}`;
		return `repo ${gitToplevel(toolCwd) ?? toolCwd}`;
	} catch {
		return `unknown ${toolCwd}`;
	}
}

/** Blocks shell `git commit` at the bash boundary (default on; `git-deny-shell-commit` in the git-me settings). */
export function shellCommitDenyHook() {
	const blocker = shellCommitBlocker();
	return hook(ToolTask, {
		beforeTool: async (call) => {
			const blocked = await blocker({ toolName: call.name, input: call.arguments });
			return blocked?.block ? { block: blocked.reason } : undefined;
		},
	});
}

/** The gate on the git-me write tools. */
export function approvalGate(harness?: { readonly value: OpenHarness | undefined }) {
	const policy: ApprovalGatePolicy = {
		plugin: "git-me",
		asked: ASKED,
		request: GitMeApproval,
		why: "The agent wants to write to git or GitHub as you.",
		noun: "git or GitHub write",
		questionFor: (name, args) => questionFor(name, args),
		applyEdit: (question, args, text) => applyEdit(question, args, text),
		stateFingerprint: (name, args, cwd) => stateFingerprint(name, args, cwd),
	};
	return sharedApprovalGate(policy, harness);
}
