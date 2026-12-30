// The git-me tools, ported from @estebanforge/pi-git-me: the tool definitions in lib/tools are the extension's own,
// adapted to Pi Roam's tool shape through the shared session core. git and gh run in the session's working folder on
// the machine Pi Roam's server runs on; a session working on another machine is refused, since the tools shell out to
// local git and gh.

import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { roamTools, sessionFolder, type ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { issueCommentEditTool, prCommentEditTool } from "./lib/tools/comment-edit.ts";
import { commitTool } from "./lib/tools/commit.ts";
import { currentBranchTool } from "./lib/tools/current-branch.ts";
import { diffTool } from "./lib/tools/diff.ts";
import { discussionCommentTool } from "./lib/tools/discussion-comment.ts";
import { discussionCreateTool } from "./lib/tools/discussion-create.ts";
import { issueCommentTool } from "./lib/tools/issue-comment.ts";
import { issueCreateTool } from "./lib/tools/issue-create.ts";
import { logTool } from "./lib/tools/log.ts";
import { prCommentTool } from "./lib/tools/pr-comment.ts";
import { prInfoTool } from "./lib/tools/pr-info.ts";
import { prReviewTool } from "./lib/tools/pr-review.ts";
import { prUpsertTool } from "./lib/tools/pr-upsert.ts";
import { statusTool } from "./lib/tools/status.ts";

const TOOLS: readonly ToolDefinition[] = [
	statusTool,
	diffTool,
	logTool,
	currentBranchTool,
	prInfoTool,
	commitTool,
	prUpsertTool,
	prCommentTool,
	prReviewTool,
	issueCommentTool,
	issueCommentEditTool,
	prCommentEditTool,
	issueCreateTool,
	discussionCreateTool,
	discussionCommentTool,
];

/** What the agent is told before the tools' descriptions. */
export const GUIDANCE = [
	"git-me tools drive git and the gh CLI as you, in the session's working folder.",
	"Reach for git_status, git_diff, git_log, git_current_branch and git_pr_info before drafting a commit, PR, review, issue or discussion, so the draft is grounded in the real diff and PR state.",
	"Write tools (git_commit, git_pr_upsert, git_pr_comment, git_pr_review, git_issue_comment, git_issue_comment_edit, git_pr_comment_edit, git_issue_create, git_discussion_create, git_discussion_comment) ask a person for approval on a card under the call before they run: call them directly with your best draft; Pi Roam parks the call until the person answers yes or no.",
	"Do not run git commit, gh pr create/edit/comment/review, gh issue create/comment or gh api writes through bash; use the git-me tools.",
].join(" ");

/** The git-me tools as Pi Roam tools: the model calls them directly. */
export function gitMeTools(harness: { readonly value: OpenHarness | undefined }) {
	return roamTools(TOOLS, {
		prepare: async (_def, _args, api, context) => {
			const folder = await sessionFolder(harness, api.conversationId, context);
			if (!folder.ok) {
				return {
					error: folder.remote
						? `git-me: ${folder.reason}; git-me runs on the machine Pi Roam's server runs on.`
						: `git-me: ${folder.reason}.`,
				};
			}
			return { ctx: { cwd: folder.cwd, hasUI: true, ui: {} } };
		},
	});
}
