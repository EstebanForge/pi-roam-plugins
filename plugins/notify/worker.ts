// What a session answered last, and who it was for, read on its worker when the server asks: whether anyone waits for an
// answer is told by what it followed.
import {
	allow,
	type Context,
	constant,
	defineFacet,
	deny,
	type PiRoamPrincipal,
	until,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import type { Conversation, EntryRecord } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Turns } from "./contract.ts";

/** How many entries are read at most: tool calls and results are entries too. */
const PAGE = 100;
const PAGES_MAX = 20;
/** Enough for its first sentences, or a question at its end. */
const TEXT_MAX = 8_000;

/** Who waits for the answer to it, and whether a failure over it is to be told: another agent hears of its own. */
type From = { readonly person: string | null; readonly fails: boolean };
type Answer = { readonly at: number; readonly text: string; readonly person: string | null };

const NOBODY: From = { person: null, fails: false };

export default defineFacet((host) => {
	host.serve(
		Turns,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const settings = self.registry(SessionSettings);
			return {
				read: async ({ since }, ctx) => {
					const open = await until(harness, (value) => value !== undefined, ctx);
					const now = await until(settings, (value) => value !== undefined, ctx);
					if (!open || !now?.known || now.ended) return { answers: [], last: NOBODY };
					const conversation = await open.durable.conversation(conversationId(now.main), ctx);
					if (conversation === undefined) return { answers: [], last: NOBODY };
					const { answers, last } = await turnsOf(conversation, since, ctx);
					return { answers, last };
				},
			};
		},
		{ admit: (_params, principal) => constant((principal as PiRoamPrincipal).kind === "server" ? IN : OUT) },
	);
});

const IN = allow({});
const OUT = deny("notify: what a session answered is for the server only");

async function turnsOf(conversation: Conversation, since: number, ctx: Context) {
	const answers: Answer[] = [];
	/** Those whose input is still further back. */
	let open: { at: number; text: string }[] = [];
	let last: From | undefined;
	let cursor: Parameters<Conversation["entries"]>[2];
	for (let read = 0; read < PAGES_MAX; read++) {
		const page = await conversation.entries({ order: "descending" }, PAGE, cursor, ctx);
		for (const entry of page.items) {
			const from = fromOf(entry);
			if (from !== undefined) {
				last ??= from;
				answers.push(...open.map((answer) => ({ ...answer, person: from.person })));
				open = [];
				continue;
			}
			const answer = answerOf(entry);
			if (answer === undefined) continue;
			if (answer.at <= since) return { answers, last: last ?? NOBODY };
			open.push(answer);
		}
		cursor = page.next;
		if (cursor === undefined) break;
	}
	return { answers, last: last ?? NOBODY };
}

/**
 * Who set the agent going with `entry`; `undefined` for what only goes on with it: an answer, a tool's result, a word of
 * its own subagents, the outcome of what it asked.
 */
function fromOf(entry: EntryRecord): From | undefined {
	const author = inputAuthor(entry);
	switch (author?.kind) {
		case undefined:
		case "subagent":
		case "conversation":
			return undefined;
		case "person":
			return { person: author.person, fails: true };
		case "plugin":
			return { person: null, fails: true };
		case "agent":
			return NOBODY;
	}
}

/** `entry` as an answer that ended a run with words. */
function answerOf(entry: EntryRecord): { readonly at: number; readonly text: string } | undefined {
	const message = entry.model?.[0];
	if (message?.role !== "assistant" || message.stopReason !== "stop") return undefined;
	const text = message.content
		.flatMap((part) => (part.type === "text" ? [part.text] : []))
		.join("")
		.trim();
	const short = text.length <= TEXT_MAX ? text : `${text.slice(0, TEXT_MAX / 2)}\n\n${text.slice(-TEXT_MAX / 2)}`;
	return { at: message.timestamp, text: short };
}
