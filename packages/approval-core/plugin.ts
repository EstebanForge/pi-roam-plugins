// The shared approval request definition for Pi Roam plugins that gate writes on a person's approval: one request
// kind per plugin (`<plugin>.approval`), with the shared input/answer schemas and the version 1 migration.

import { type Plugin, participant, type Static } from "@earendil-works/pi-roam/v1";
import { ApprovalAnswerSchema, ApprovalInputSchema } from "./schema.ts";

/** What differs per plugin in its approval request. */
export interface ApprovalRequestOptions {
	/** The request's title, as the Inbox and the card show it. */
	readonly title: string;
	/** What the Inbox says while the request waits. */
	readonly waiting: string;
}

/** The plugin's approval request kind: a person in the session answers a write tool's call on its card (or in the
 * Inbox) before the call runs. Raised by the gate from the call it parks (`notice: false`: its settlement wakes the
 * call). */
export function defineApprovalRequest<P extends string>(plugin: Plugin<P>, options: ApprovalRequestOptions) {
	return plugin.request("approval", {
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
		title: options.title,
		describe: ({ tool, title }) => `${tool}: ${title}`,
		waiting: options.waiting,
	});
}
