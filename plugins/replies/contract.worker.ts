// What Replies takes from other plugins on a session's worker: what an answer in their own language already offers the
// person, so that the answer's own next steps become the replies and no model is asked for others.
import { repliesPlugin } from "./plugin.ts";

export type Offered = {
	/** The next steps the agent wrote, each a whole message of the person's: the replies then, as they stand. */
	readonly steps: readonly string[];
	/** The answer waits for the person itself, by a form to fill in or a choice to make: no replies are made up beside it. */
	readonly asks: boolean;
};

/** Reads the text of an answer; `undefined` for one that has nothing of this plugin's in it. Pure and quick. */
export type AnswerOffers = { offers(answer: string): Offered | undefined };
export const AnswerOffers = repliesPlugin.registry<AnswerOffers, readonly AnswerOffers[]>("answer-offers", {
	version: 1,
});

/** What an answer offers by all that `readers` read in it; `undefined` where none reads anything. */
export function offeredIn(readers: readonly AnswerOffers[], answer: string): Offered | undefined {
	const read = readers.flatMap((reader) => reader.offers(answer) ?? []);
	if (read.length === 0) return undefined;
	return { steps: [...new Set(read.flatMap(({ steps }) => steps))], asks: read.some(({ asks }) => asks) };
}
