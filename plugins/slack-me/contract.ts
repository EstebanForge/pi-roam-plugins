// The Slack approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).
// `draft` is the message text the person may edit in place; `text` in the answer is that edited text, which the gate
// writes into the tool's arguments before the call runs.

import { defineApprovalRequest } from "@estebanforge/pi-roam-approval-core/plugin";
import { slackPlugin } from "./plugin.ts";

export const SlackApproval = defineApprovalRequest(slackPlugin, {
	title: "Approve a Slack write",
	waiting: "Waiting for a person to approve the Slack write",
});
