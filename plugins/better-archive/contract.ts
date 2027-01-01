import { arr, bool, lit, method, num, obj, opt, Server, type Static, str, union, viewer } from "@earendil-works/pi-roam/v1";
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

export const ArchiveTranscriptItem = obj({
	id: num(),
	role: union([lit("user"), lit("assistant"), lit("tool")]),
	text: str(),
	author: opt(str()),
	toolName: opt(str()),
	isError: opt(bool()),
	at: opt(num()),
});
export type ArchiveTranscriptItem = Static<typeof ArchiveTranscriptItem>;

export const ArchiveTranscriptReason = union([
	lit("not-archived"),
	lit("missing-store"),
	lit("unsupported-schema"),
	lit("invalid-id"),
]);
export type ArchiveTranscriptReason = Static<typeof ArchiveTranscriptReason>;

export const ArchiveTranscriptResult = union([
	obj({
		kind: lit("ok"),
		items: arr(ArchiveTranscriptItem),
		truncated: bool(),
	}),
	obj({
		kind: lit("unavailable"),
		reason: ArchiveTranscriptReason,
	}),
]);
export type ArchiveTranscriptResult = Static<typeof ArchiveTranscriptResult>;

/**
 * Read-only archived session transcript reader, owners only (`admitOwner`). Reads the worker SQLite store directly
 * because core denies all holds on archived workspaces.
 */
export const ArchiveTranscript = betterArchivePlugin.remote("transcript", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		read: method(obj({ session: str() }), ArchiveTranscriptResult),
	},
});
