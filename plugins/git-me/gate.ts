// The gate on the git-me write tools, on Pi Roam's native approval request: a write tool's call raises a request from
// the call (its card shows under the call) and parks until a person answers; the answer wakes the call, which runs or
// is refused. A call whose arguments changed since it was asked about is refused: an approval is for what the person
// read. The draft the person edits in the card (commit message, PR title and body, comment body) is written into the
// call's arguments on approval. The hook reruns on every wake, so the request id and the arguments asked about are
// memoized in the call's task.

import type { JsonObject, RequestId } from "@earendil-works/pi-roam/v1";
import {
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { resolve as resolvePath } from "node:path";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { GitMeApproval } from "./contract.ts";
import { shellCommitBlocker } from "./lib/deny.ts";
import { gitCurrentBranch, gitToplevel, stagedDiffDigest } from "./lib/git.ts";
import { formatCommitMessage } from "./lib/format.ts";
import { gitMePlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the arguments a person read. */
type Asked = { readonly request: RequestId; readonly args: string; readonly state: string };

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

/** What a person is asked about `name` with `args`: its title, the details, and the draft they may edit. */
export type ApprovalQuestion = {
	readonly tool: string;
	readonly title: string;
	readonly summary: string;
	readonly draft?: string;
	readonly draftLabel?: string;
	readonly field?: DraftField;
};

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

/** The session's working folder, where the write tools run. */
async function gateCwd(harness: { readonly value: OpenHarness | undefined } | undefined, conversationId: string, context: never): Promise<string> {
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
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const question = questionFor(call.name, call.arguments);
			if (question === undefined) return undefined;
			const cwd = await gateCwd(harness, api.conversationId, context as never);
			const state = stateFingerprint(call.name, call.arguments, cwd);
			const asked = await api.memo<Asked>(ASKED, context);
			const args = JSON.stringify(call.arguments);
			if (asked !== undefined && asked.args !== args)
				return { block: "The request changed after a person was asked about it." };
			// The person approved a repository state, not only arguments: staged content or branch moving while the
			// call is parked refuses the write.
			if (asked !== undefined && asked.state !== state)
				return { block: `The repository state changed while waiting for approval (was: ${asked.state}; now: ${state}). Nothing was done; re-run the tool.` };
			const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") {
				const decision = decisionOf(settled.value);
				if (!decision.allow) return { block: refusal(settled.value) };
				if (question.draft !== undefined && decision.text !== undefined && decision.text !== question.draft) {
					return { arguments: applyEdit(question, call.arguments, decision.text) as JsonObject };
				}
				return undefined;
			}
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
			try {
				receipt = await raiseAsAgents(
					GitMeApproval,
					{
						input: { ...question, summary: question.summary === "" ? `state at approval: ${state}` : `${question.summary}\n\nstate at approval: ${state}` },
						why: "The agent wants to write to git or GitHub as you.",
					},
					withRequestInvocation(gated, context),
				);
			} catch (error) {
				if (asked === undefined) throw error;
				return { sleep: { signals: [RequestSettled.key(asked.request)] } };
			}
			if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, args, state }, context);
			if (receipt.status !== "open" && receipt.status !== "resolved")
				return { block: refusal({ status: receipt.status }) };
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
function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this git or GitHub write in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this git or GitHub write.";
}
