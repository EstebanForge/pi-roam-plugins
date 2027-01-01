import { obj, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { betterArchivePlugin } from "./plugin.ts";

/**
 * The archive board: one fixed thing seeded in Pi. The rail link opens it inside Coding, whose frame owns the real
 * rail and draws the board in its main area.
 */
export const ArchiveBoard = betterArchivePlugin.thing("board", {
	version: 1,
	input: obj({}),
	seed: { name: "Archive", input: {} },
	// A reader at a place sees the board there: without a tick nobody is let in on the seeded thing.
	ticks: {
		read: { label: messages.message("boardRead"), atLeast: viewer },
	},
});

/** The board's one view: the archived chats page, hosted by Coding's main area. */
export const ArchiveBoardView = betterArchivePlugin.view("board");
