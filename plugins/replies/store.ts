// What a session keeps: each conversation's latest suggestions, and which answer's own next steps they were.
import {
	type FacetHost,
	int,
	keyed,
	method,
	nullable,
	obj,
	opt,
	type PiRoamPrincipal,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { type Step, Suggested } from "./contract.ts";
import { ARCHIVE } from "./ids.ts";
import { repliesPlugin } from "./plugin.ts";

const Kept = obj({ suggested: nullable(Suggested), stepsOf: nullable(int()) });

const stepOf = (text: string): Step =>
	text === "Archive this session" ? { kind: "do", action: ARCHIVE } : { kind: "say", text };

export const KeptReplies = repliesPlugin.document("kept", {
	schema: Kept,
	version: 6,
	// Version 1 held the replies alone, version 2 also whether to point at the first (`point`), version 3 no `stepsOf`: an
	// answer's own steps came without words to mark. Up to version 4 each was words to send, Archive too;
	// version 5 lacked only what an action is about.
	migrate: (old, from) => {
		if (from === 5) return old as Static<typeof Kept>;
		const { suggested, stepsOf } = old as {
			suggested: { answer: number; replies: string[]; key?: string | null } | null;
			stepsOf?: number | null;
		};
		const key = suggested?.key ?? null;
		return {
			suggested: suggested && { answer: suggested.answer, steps: suggested.replies.map(stepOf), key },
			stepsOf: from === 4 ? (stepsOf ?? null) : suggested && key === null ? suggested.answer : null,
		};
	},
	keyed: true,
	persist: true,
	initial: () => ({ suggested: null, stepsOf: null }),
	// A small value written whole: only the latest is kept.
	checkpointWhen: () => true,
});

/** Each conversation's replies and their one write. This plugin's only: it checks no caller. */
export const Store = repliesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		kept: keyed(Kept),
		/** `stepsOf` stays as it was where it is left out. */
		put: method(obj({ conversation: ConversationKey, suggested: nullable(Suggested), stepsOf: opt(int()) })),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const kept = self.document(KeptReplies);
		return {
			kept,
			put: ({ conversation, suggested, stepsOf }, ctx) =>
				self.tx(async (tx) => {
					const now = await tx.draft(kept, conversation);
					now.suggested = suggested;
					if (stepsOf !== undefined) now.stepsOf = stepsOf;
					return null;
				}, ctx),
		};
	});
}
