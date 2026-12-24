// The Asana approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { bool, obj, opt, participant, str, type Static } from "@earendil-works/pi-roam/v1";
import { asanaPlugin } from "./plugin.ts";

const ApprovalInput = obj({
	tool: str({ max: 100 }),
	title: str({ max: 400 }),
	summary: str({ max: 20_000 }),
	draft: opt(str({ max: 20_000 })),
	draftLabel: opt(str({ max: 100 })),
	field: opt(str({ max: 100 })),
	});

const ApprovalAnswer = obj({ allow: bool(), text: opt(str({ max: 20_000 })) });

export const AsanaApproval = asanaPlugin.request("approval", {
	version: 2,
	input: ApprovalInput,
	answer: ApprovalAnswer,
	// Version 1 was { tool, title, summary } answered with { allow }: both carry over as they are.
	migrate: {
	input: (old) => old as Static<typeof ApprovalInput>,
	answer: (old) => old as Static<typeof ApprovalAnswer>,
	},
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: "Approve an Asana write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the Asana write",
});
