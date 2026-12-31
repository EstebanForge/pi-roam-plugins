// What Pi can open from a pill: the changes in the session's folder, the file an answer names, and the next session that waits
// for the person. Pi has a command for none of them, so they are its own panes and pages. They only open.
import { BACKGROUND_CONTEXT, PI_WORKSPACE, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import {
	CallSplitIcon,
	ChevronRightIcon,
	DescriptionIcon,
	useHeld,
	useLinks,
	useSelection,
} from "@earendil-works/pi-roam/v1/web";
import { useFileLink } from "@earendil-works/pi-roam/v1/web/files";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs";
import { useEffect, useState } from "react";
import type { PillAction, Where } from "./contract.web.ts";
import { CHANGES, FILE, NEXT } from "./ids.ts";
import { messages } from "./messages.ts";
import { WaitsForMe } from "./waits.ts";

const NO_READ = [] as const;
/** How much of a name a pill shows. */
const NAME_MAX = 28;
const short = (name: string) => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name);

/** Whether the folder of the conversation has anything its base doesn't; `undefined` until that is known. */
function useChanged({ session, conversation }: Where): boolean | undefined {
	const at = useConversationLocation(session, conversation);
	const reviewed = useHeld(Vcs, { session }, NO_READ);
	const review = reviewed.kind === "ready" ? reviewed.held.plain : undefined;
	const { machine, folder } = (at.kind === "ready" ? at.chosen : null) ?? {};
	const [changed, setChanged] = useState<boolean>();
	useEffect(() => {
		if (review === undefined || machine === undefined || folder === undefined) return;
		const gone = new AbortController();
		const context = withAbortSignal(gone.signal, BACKGROUND_CONTEXT);
		const look = async () => {
			const read = await review.stack({ at: { machine, folder } }, context);
			if (read.kind === "none") return false;
			const { base, revisions } = read.stack;
			const newest = revisions[0];
			// Compared with nothing it would be all there ever was: then only what isn't committed counts.
			if (base === null) return newest !== undefined && newest.kind !== "commit";
			const oldest = revisions.at(-1);
			if (newest === undefined || oldest === undefined) return false;
			const range = { from: oldest.revision, to: newest.revision };
			const { files, folders } = await review.files({ at: { machine, folder }, range }, context);
			return files.length + folders.length > 0;
		};
		look()
			.catch(() => false)
			.then((found) => {
				if (!gone.signal.aborted) setChanged(found);
			});
		return () => gone.abort();
	}, [review, machine, folder]);
	if (at.kind === "loading" || reviewed.kind === "loading") return undefined;
	return review === undefined || machine === undefined ? false : changed;
}

const changes: PillAction = {
	id: CHANGES,
	title: messages.message("changes"),
	icon: CallSplitIcon,
	use: (where) => {
		const changed = useChanged(where);
		const side = useSessionSide();
		if (side === undefined) return undefined;
		if (changed === undefined) return "wait";
		return changed ? { run: async () => void side.open(ChangesPaneToken, where.conversation) } : undefined;
	},
};

const file: PillAction = {
	id: FILE,
	title: messages.message("file"),
	icon: DescriptionIcon,
	use: ({ of: path = "" }) => {
		const open = useFileLink(path);
		if (open === undefined) return undefined;
		return { title: messages.message("open", short(path.split("/").at(-1) ?? path)), run: async () => void open() };
	},
};

const next: PillAction = {
	id: NEXT,
	title: messages.message("next"),
	icon: ChevronRightIcon,
	use: ({ session }) => {
		const waiting = useSelection(WaitsForMe, { workspace: PI_WORKSPACE });
		const links = useLinks();
		if (waiting.kind === "loading") return "wait";
		const others = waiting.kind === "ready" ? waiting.rows.filter(({ row }) => row !== (session as string)) : [];
		// A question or a failure before an answer nobody has read; the one that waits longest first.
		const one = others.find(({ attention }) => attention !== "none") ?? others[0];
		if (one === undefined) return undefined;
		return {
			title: messages.message("nextIs", short(one.name)),
			run: async () => void links.open({ kind: "workspace", workspace: one.row }),
		};
	},
};

export const OPENS: readonly PillAction[] = [changes, file, next];
