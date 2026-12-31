// Archive as a pill's action, as Pi's own in the sidebar's menu does it: by the person's rights at the place above, the
// page gone to that place first, so that it never shows a session that is away. And its way back.
import type { Context, MessageData, SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ArchiveIcon, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import type { Done, PillAction, Run } from "./contract.web.ts";
import { ARCHIVE } from "./ids.ts";
import { messages } from "./messages.ts";

const INFO = ["info"] as const;
const NO_READ = [] as const;

/** Puts `session` away and says `said`; "wait" until it is known whether the person may; nothing for no session. */
export function useArchive(
	session: SessionId | undefined,
): ((said: MessageData, context: Context) => Promise<Done>) | "wait" | undefined {
	const workspace = session as string | undefined as WorkspaceId | undefined;
	const own = useWorkspace(workspace, INFO);
	const parent = own.kind === "ready" ? (own.held.data.info.parent ?? undefined) : undefined;
	const above = useWorkspace(parent, NO_READ);
	const links = useLinks();
	if (workspace === undefined) return undefined;
	if (own.kind === "loading" || (parent !== undefined && above.kind === "loading")) return "wait";
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	if (move === undefined || parent === undefined) return undefined;
	return async (said, context) => {
		links.replace({ kind: "workspace", workspace: parent });
		await move.archiveWorkspace({ workspace, archived: true }, context);
		return { said, useUndo: backTo(workspace, parent) };
	};
}

const backTo = (workspace: WorkspaceId, parent: WorkspaceId) => (): Run | undefined => {
	const above = useWorkspace(parent, NO_READ);
	const links = useLinks();
	const move = above.kind === "ready" ? above.held.can.move : undefined;
	if (move === undefined) return undefined;
	return async (context) => {
		await move.archiveWorkspace({ workspace, archived: false }, context);
		links.open({ kind: "workspace", workspace });
	};
};

export const ARCHIVES: PillAction = {
	id: ARCHIVE,
	title: messages.message("archive"),
	icon: ArchiveIcon,
	use: ({ session }) => {
		const archive = useArchive(session);
		return typeof archive === "function"
			? { run: (context) => archive(messages.message("archived"), context) }
			: archive;
	},
};
