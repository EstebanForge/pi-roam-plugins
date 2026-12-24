import { agentMemoryPlugin } from "./plugin.ts";

export const messages = agentMemoryPlugin.messages({
	en: {
		title: "Agent memory",
		read: "Read",
		edit: "Edit",
		approveDelete: "Delete from memory",
		waiting: "Waiting for a person to approve the memory deletion",
	},
});
