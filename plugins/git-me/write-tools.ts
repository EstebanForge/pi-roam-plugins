// The git-me write tools the gate covers and the transcript shows a result card for. Kept apart from gate.ts so the
// web facet can name them without loading the worker side.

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
