// The Slack write tools that get a transcript result card (posted and edited messages carry the permalink; a delete
// shows its success line alone). Kept apart from gate.ts so the web facet can name them without loading the worker side.

export const RESULT_TOOLS: readonly string[] = [
	"slack_post_message",
	"slack_update_message",
	"slack_delete_message",
];
