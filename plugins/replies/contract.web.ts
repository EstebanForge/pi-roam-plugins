// What Replies takes from other plugins' pages: how a pill's action looks and what a press on it does. Its other half, in
// `contract.server.ts`, says when it fits.
import type { Context, MessageData, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { componentOf } from "@earendil-works/pi-roam/v1/web";
import type { ComponentType, ReactNode } from "react";

/** The conversation a pill stands in; `of`: what its action is about, where its server half or an answer says so. */
export type Where = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly of?: string | undefined;
};
export type Run = (context: Context) => Promise<unknown>;

/** What is said once it is done, for a moment: a word or two, and the way back where there is one. */
export type Done = {
	readonly said: MessageData;
	/** A hook: takes it back as the person; `undefined` while that can't be done. Kept while the words show. */
	readonly useUndo?: () => Run | undefined;
};

/** What keeps it from being done, in a few words, and what the agent is asked, at a press, to clear it. */
export type Stuck = { readonly stuck: MessageData; readonly ask: MessageData };

/** What a press does. */
export type Press = {
	/** In place of the action's own title, such as with a name in it. */
	readonly title?: MessageData;
} & (
	| {
			/** Answers what to say of it, or nothing where the result shows by itself. What it throws is said in the page's bar. */
			readonly run: (context: Context) => Promise<Done | Stuck | undefined>;
	  }
	/** A page outside Pi, opened beside it. */
	| { readonly href: string }
);

export type PillAction = {
	/** The id of its `SessionAction`. */
	readonly id: string;
	/** One to three words, a verb first. */
	readonly title: MessageData;
	readonly icon: ComponentType;
	/**
	 * A hook: what a press does, as the person and with their rights; `undefined`: it can't be done and nothing shows;
	 * "wait": that isn't known yet, and the row waits for it a moment.
	 */
	readonly use: (where: Where) => Press | "wait" | undefined;
	/** The session goes to the Archive once `run` is done, by Replies, and `said` says both. */
	readonly archives?: true;
};

/**
 * `actions` as a web facet contributes them, to Pi's own `Components`: each a component by its action's id that hands
 * the action to whatever asks for it, so that nothing is missing where Replies isn't there.
 */
export const offered = (actions: readonly PillAction[]): readonly ReturnType<typeof componentOf>[] =>
	actions.map((action) => componentOf<Asks>({ name: action.id }, ({ children }) => children(action)));
export type Asks = { readonly children: (action: PillAction) => ReactNode };
