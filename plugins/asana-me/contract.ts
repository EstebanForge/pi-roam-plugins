// The Asana approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { defineApprovalRequest } from "@estebanforge/pi-roam-approval-core/plugin";
import { asanaPlugin } from "./plugin.ts";

export const AsanaApproval = defineApprovalRequest(asanaPlugin, {
	title: "Approve an Asana write",
	waiting: "Waiting for a person to approve the Asana write",
});
