import { betterArchivePlugin } from "./plugin.ts";

export const messages = betterArchivePlugin.messages({
	en: {
		app: "Archive",
		railLink: "Archive",
		boardRead: "View Archive",
		subtitle: "Archived chats across every project.",
		loading: "Loading…",
		notAvailable: "Not available",
		nothingArchived: "Nothing archived.",
		loadMore: "Load more",
		restore: "Restore",
		openSession: (name: string) => `Restore and open ${name}`,
		delete: "Delete",
		deleteTitle: "Delete archived chat?",
		deleteText: (name: string) => `“${name}” will be deleted permanently. This can't be undone.`,
		untitledSession: "Untitled session",
		globalPlace: "Global",
		archivedAt: (name: string) => `Archived chat: ${name}`,
	},
});
