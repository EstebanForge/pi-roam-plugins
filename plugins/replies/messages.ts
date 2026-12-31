// The texts people read.
import { repliesPlugin } from "./plugin.ts";

export const messages = repliesPlugin.messages({
	en: {
		suggested: "Suggested replies",
		hint: "Press to send, hold to edit",
		edit: "Edit before sending",
		on: "On",
		off: "Off",
		archive: "Archive",
		archived: "Archived",
		undo: "Undo",
		fix: "Fix it",
		changes: "See changes",
		file: "Open file",
		open: (name: string) => `Open ${name}`,
		next: "Next session",
		nextIs: (name: string) => `Next: ${name}`,
		paste: "Paste",
	},
});
