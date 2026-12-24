// The Slack approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).
// `draft` is the message text the person may edit in place; `text` in the answer is that edited text, which the gate
// writes into the tool's arguments before the call runs.

import { bool, obj, opt, participant, str } from "@earendil-works/pi-roam/v1";
import { slackPlugin } from "./plugin.ts";

export const SlackApproval = slackPlugin.request("approval", {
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
	title: "Approve a Slack write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the Slack write",
});
