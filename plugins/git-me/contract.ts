// The GitMe approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).
// `draft` is the text the person may edit in place (commit message, PR title and body, comment body); `text` in the
// answer is that edited text, which the gate writes into the tool's arguments before the call runs.

import { defineApprovalRequest } from "@estebanforge/pi-roam-approval-core/plugin";
import { gitMePlugin } from "./plugin.ts";

export const GitMeApproval = defineApprovalRequest(gitMePlugin, {
	title: "Approve a git or GitHub write",
	waiting: "Waiting for a person to approve the git or GitHub write",
});
