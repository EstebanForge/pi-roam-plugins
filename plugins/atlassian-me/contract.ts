// The Atlassian approval request: a person in the session answers a write tool's call on its card (or in the Inbox)
// before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the call).

import { admin, bool, editor, method, obj, opt, participant, str, viewer, type Static } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { atlassianPlugin } from "./plugin.ts";

const ApprovalInput = obj({
	tool: str({ max: 100 }),
	title: str({ max: 400 }),
	summary: str({ max: 20_000 }),
	draft: opt(str({ max: 20_000 })),
	draftLabel: opt(str({ max: 100 })),
	field: opt(str({ max: 100 })),
	});

const ApprovalAnswer = obj({ allow: bool(), text: opt(str({ max: 20_000 })) });

export const AtlassianApproval = atlassianPlugin.request("approval", {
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
	title: "Approve an Atlassian write",
	describe: ({ tool, title }) => `${tool}: ${title}`,
	waiting: "Waiting for a person to approve the Atlassian write",
});

/** The tool groups' switches, each saying whether its group's tools reach the agents (on unless set). */
export const TOOL_SWITCHES = {
	jira: bool(),
	jiraSoftware: bool(),
	confluence: bool(),
};

/** The tool groups' switches, as one value. */
export const AtlassianSwitches = obj(TOOL_SWITCHES);
export type AtlassianSwitches = Static<typeof AtlassianSwitches>;

/** Some of the tool groups' switches: those left out stay as they are (or start on, at a make). */
export const SomeToolSwitches = obj({
	jira: opt(bool()),
	jiraSoftware: opt(bool()),
	confluence: opt(bool()),
});

/**
 * Atlassian tools: while the agents hold one with Read, the groups its switches turn on give their tools. Read gives the
 * switches; Edit changes them (`set`), a person's at Editor, the agents' only at Admin. Seeded in Pi with every group
 * on; a nearer one replaces it for its subtree (`override`).
 */
export const AtlassianToolsKind = atlassianPlugin.thing("tools", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: TOOL_SWITCHES,
	methods: {
		/** Sets the switches given; the others stay. */
	set: method(SomeToolSwitches),
	},
	ticks: {
	read: { label: messages.message("tickRead"), gives: ["jira", "jiraSoftware", "confluence"], atLeast: viewer },
	edit: { label: messages.message("tickEdit"), gives: ["read", "set"], atLeast: { people: editor, agents: admin } },
	},
	input: SomeToolSwitches,
	seed: { name: "Atlassian tools", input: {} },
});
