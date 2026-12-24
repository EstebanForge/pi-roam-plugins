// The git-me approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { bool, obj, participant, str } from "@earendil-works/pi-roam/v1";
import { gitMePlugin } from "./plugin.ts";

export const GitMeApproval = gitMePlugin.request("approval", {
	version: 1,
	input: obj({
		tool: str({ max: 100 }),
		title: str({ max: 400 }),
		summary: str({ max: 20_000 }),
	}),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: "Approve a git or GitHub write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the git or GitHub write",
});
