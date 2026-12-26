import { sessionAutoNamePlugin } from "./plugin.ts";

export const messages = sessionAutoNamePlugin.messages({
	en: {
		title: "Session auto name",
		commandsTitle: "Session commands",
		read: "Read",
		edit: "Edit",
	},
});
