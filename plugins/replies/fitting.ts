// Which actions may be done in a session now, by what each says of itself (`contract.server.ts`). And Archive's own, and what
// Pi can open.
import {
	type Ctx,
	type PiRoamPrincipal,
	type RegistryValue,
	type SessionId,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ArchiveHolds, SessionAction } from "./contract.server.ts";
import { ARCHIVE, CHANGES, FILE, NEXT } from "./ids.ts";

/** How long an action may take to say whether it fits (ms). */
const PATIENCE = 4_000;

export const archive = (holds: Pick<RegistryValue<readonly ArchiveHolds[]>, "value">): SessionAction => ({
	id: ARCHIVE,
	says: "Puts this session in the Archive, when it is finished. It can be taken out again.",
	ends: true,
	idle: true,
	fits: async (session, server) => {
		const held = await Promise.all(holds.value.map((one) => one.holds(session, server)));
		return !held.includes(true);
	},
});

const always = async () => true;
/** What only opens: the page knows by itself whether there is anything to open. */
export const OPENS: readonly SessionAction[] = [
	{
		id: CHANGES,
		says: "Shows the user the changed files with their lines. For work that changed code or text and that the user should look at before it goes on.",
		fits: always,
	},
	{
		id: FILE,
		says: "Opens a file the latest message names, for the user to read or look at.",
		fits: always,
	},
	{
		id: NEXT,
		says: "Takes the user to the next of their other sessions that waits for them. For when this thread is finished, or only waits for something: there is nothing for them to do here then.",
		fits: always,
	},
];

/** Those of `actions` that fit `session`, asked as the server; for a press also by whether anything works there. */
export async function fittingIn(
	session: SessionId,
	actions: readonly SessionAction[],
	to: "suggest" | "press",
	server: Ctx<PiRoamPrincipal>,
): Promise<SessionAction[]> {
	const late = Promise.withResolvers<boolean>();
	const timer = setTimeout(() => late.resolve(false), PATIENCE);
	try {
		const works = to === "press" && actions.some(({ idle }) => idle) && (await isAtWork(session, server));
		const fit = await Promise.all(
			actions.map((one) =>
				one.idle && works
					? false
					: Promise.race([(async () => one.fits(session, server))().catch(() => false), late.promise]),
			),
		);
		const fitting = actions.filter((_one, at) => fit[at]);
		// A plugin that knows how this session ends says more than Archive does: its action takes that one's place.
		const known = fitting.some(({ id, ends }) => ends && id !== ARCHIVE);
		return known ? fitting.filter(({ id }) => id !== ARCHIVE) : fitting;
	} finally {
		clearTimeout(timer);
	}
}

/** Whether anything works in `session` or waits on a person there. */
async function isAtWork(session: SessionId, server: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const place = await server.get(Workspace, { workspace: session as string as WorkspaceId });
	const activity = await place.activity?.watch(server);
	if (activity === undefined) return false;
	const { attention } = activity.value;
	await activity.stop();
	return attention === "working" || attention === "needs-you";
}
