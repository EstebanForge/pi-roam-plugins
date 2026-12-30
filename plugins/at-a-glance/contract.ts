import { attention, obj, unread, viewer } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { messages } from "./messages.ts";
import { atAGlancePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const AtAGlanceApp = atAGlancePlugin.app("app");

/**
 * The board thing at-a-glance draws in: one fixed thing seeded in Pi. The app redirects to it inside Coding, whose
 * frame owns the real rail (see `at-a-glance-app.tsx`).
 */
export const AtAGlanceBoard = atAGlancePlugin.thing("board", {
	version: 1,
	input: obj({}),
	seed: { name: "At a glance", input: {} },
	// A reader at a place sees the board there: without a tick nobody is let in on the seeded thing.
	ticks: {
		read: { label: messages.message("boardRead"), atLeast: viewer },
	},
});

/** The board's one view: the at-a-glance page, hosted by Coding's main area (`nests` is the default: true). */
export const BoardView = atAGlancePlugin.view("board");

export const ActiveSessions = atAGlancePlugin.selection("active-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: attention("failed", "working"),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const UnreadSessions = atAGlancePlugin.selection("unread-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: unread(ReadAt, SessionSummary.field("answeredAt")),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const RecentSessions = atAGlancePlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
