// What Replies takes from other plugins' server code: what they know of a session that a suggestion should build on, the
// sessions where the replies are off until a person turns them on, and what can be done in a session by a press. Each contributes its own and is named nowhere
// here; with this plugin off nothing reads it.
import type { Ctx, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { repliesPlugin } from "./plugin.ts";

/**
 * Says where `session` stands, a plain sentence for each thing known ("Three files are not committed"), for the model
 * that suggests what to say next; none where there is nothing to say of it. It is asked as the server, after an
 * answer; one that fails or takes longer than four seconds is left out.
 */
export type SessionLines = { lines(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<readonly string[]> };
export const SessionLines = repliesPlugin.registry<SessionLines, readonly SessionLines[]>("session-lines", {
	version: 1,
});

/** Sessions in which the replies are off until a person turns them on there, live. */
export type OffAtFirst = readonly { readonly session: SessionId }[];
export const OffAtFirst = repliesPlugin.registry<OffAtFirst, OffAtFirst>("off-at-first", { version: 1 });

/**
 * Something a press on a pill does at once, by itself: nothing is said to the agent and no model is asked. This half says
 * whether it fits, the page's half does it (`contract.web.ts`), under the same `id`. Nothing that can't be undone, costs
 * money or reaches other people, unless what it opens asks first.
 */
export type SessionAction = {
	readonly id: string;
	/** What it does and when it is the next step, a sentence for the model that suggests: it picks by that. */
	readonly says: string;
	/**
	 * It is the last step of finished work: left out while anything is open there, and there whenever nothing is, in place
	 * of Archive. Archive itself comes back once it no longer fits and nothing holds the session (`ArchiveHolds`).
	 */
	readonly ends?: true;
	/** It is done only while nothing works in the session. */
	readonly idle?: true;
	/**
	 * Whether it could be done in `session` now, asked as the server: once an answer is there, as a page shows it, and
	 * again at the press. One that fails or takes longer than four seconds doesn't fit.
	 */
	fits(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean>;
};
export const SessionActions = repliesPlugin.registry<readonly SessionAction[], readonly SessionAction[]>(
	"session-actions",
	{ version: 1 },
);

/**
 * Says whether something keeps `session` out of the Archive: work that would be left behind, or that isn't over, such as an
 * open pull request. One is enough. Whoever knows says so here; Archive asks them all and knows none.
 */
export type ArchiveHolds = { holds(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> };
export const ArchiveHolds = repliesPlugin.registry<ArchiveHolds, readonly ArchiveHolds[]>("archive-holds", {
	version: 1,
});
