// The Asana approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { bool, obj, opt, participant, str } from "@earendil-works/pi-roam/v1";
import { asanaPlugin } from "./plugin.ts";

export const AsanaApproval = asanaPlugin.request("approval", {
	version: 1,
	input: obj({
		tool: str({ max: 100 }),
		title: str({ max: 400 }),
		summary: str({ max: 20_000 }),
		draft: opt(str({ max: 20_000 })),
		draftLabel: opt(str({ max: 100 })),
		field: opt(str({ max: 100 })),
	}),
	answer: obj({ allow: bool(), text: opt(str({ max: 20_000 })) }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: "Approve an Asana write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the Asana write",
});
