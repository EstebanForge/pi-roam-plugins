// The Asana approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { type Static, participant } from "@earendil-works/pi-roam/v1";
import { ApprovalAnswerSchema, ApprovalInputSchema } from "@estebanforge/pi-roam-approval-core/schema";
import { asanaPlugin } from "./plugin.ts";

export const AsanaApproval = asanaPlugin.request("approval", {
	version: 2,
	input: ApprovalInputSchema,
	answer: ApprovalAnswerSchema,
	// Version 1 was { tool, title, summary } answered with { allow }: both carry over as they are.
	migrate: {
	input: (old) => old as Static<typeof ApprovalInputSchema>,
	answer: (old) => old as Static<typeof ApprovalAnswerSchema>,
	},
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: "Approve an Asana write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the Asana write",
});
