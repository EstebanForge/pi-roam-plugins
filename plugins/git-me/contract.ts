// The git-me approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).
// `draft` is the text the person may edit in place (commit message, PR title and body, comment body); `text` in the
// answer is that edited text, which the gate writes into the tool's arguments before the call runs.

import { bool, obj, opt, participant, str, type Static } from "@earendil-works/pi-roam/v1";
import { gitMePlugin } from "./plugin.ts";

const ApprovalInput = obj({
	tool: str({ max: 100 }),
	title: str({ max: 400 }),
	summary: str({ max: 20_000 }),
	draft: opt(str({ max: 20_000 })),
	draftLabel: opt(str({ max: 100 })),
	field: opt(str({ max: 100 })),
	});

const ApprovalAnswer = obj({ allow: bool(), text: opt(str({ max: 20_000 })) });

export const GitMeApproval = gitMePlugin.request("approval", {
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
	title: "Approve a git or GitHub write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the git or GitHub write",
});
