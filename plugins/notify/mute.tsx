// Mute in the menu of a session's or a project's row, the person's own mark on it. Pi takes only entries with fixed words
// there, so there are two, of which the one that applies shows.
import type { MyMarks } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { Hold } from "@earendil-works/pi-roam/v1/web";
import type { RailAction, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { Muted } from "./contract.ts";
import { BellIcon, BellOffIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { notifyPlugin } from "./plugin.ts";

type SetMark = Extract<Hold<typeof MyMarks>, { readonly kind: "ready" }>["held"]["plain"]["set"];
/** Sets the person's marks, for the menu: it is there before a menu is. */
let set: SetMark | undefined;

/** Keeps it known for as long as the page has it. */
export function keepMarks(now: SetMark | undefined): () => void {
	set = now;
	return () => {
		set = undefined;
	};
}

const KINDS: readonly string[] = [SessionWorkspace.name, Project.name];

const isMuted = (row: RailRow): boolean | undefined => {
	if (row.kind !== "workspace" || !KINDS.includes(row.workspaceKind) || row.presence.kind !== "present")
		return undefined;
	return row.presence.marks[Muted.name] === true;
};

const entry = (now: boolean): RailAction => ({
	id: notifyPlugin.id(now ? "unmute" : "mute"),
	title: messages.message(now ? "unmute" : "mute"),
	// Among what plugins add, between Share and Settings.
	order: 80,
	icon: now ? BellIcon : BellOffIcon,
	appliesTo: (row) => isMuted(row) === now,
	run: async (row, ctx) => {
		if (row.kind === "workspace")
			await set?.({ workspace: row.workspace, row: row.workspace, mark: Muted.name, value: !now }, ctx);
	},
});

export const MUTE: readonly RailAction[] = [entry(false), entry(true)];
