import { quotasPlugin } from "./plugin.ts";

export const messages = quotasPlugin.messages({
	en: {
		app: "Provider Quotas",
		railLink: "Quotas",
		settingsTitle: "Quotas",
		settingsNote:
			"Pick which providers show on the quota page and drag or use the arrows to set their order. All are off by default; the choice is saved on the server.",
		read: "Read quota providers",
		edit: "Edit quota providers",
		tickRead: "Read",
		tickEdit: "Edit",
		refresh: "Refresh",
		settings: "Quota settings",
		openSettings: "Open quota settings",
		updating: "Updating from providers…",
		synced: "Synced from local environment & credentials",
		loadingSettings: "Loading provider settings…",
		querying: "Querying provider balances…",
		noProviders: "No quota providers enabled",
		noProvidersHint: "Turn providers on in Settings to show their quota cards here.",
		unavailable: "unavailable",
		saving: "Saving…",
		saved: "Saved",
		saveFailed: "Save failed",
		drag: (name: string) => `Drag ${name} to reorder`,
		moveUp: (name: string) => `Move ${name} up`,
		moveDown: (name: string) => `Move ${name} down`,
		showProvider: (name: string) => `Show ${name} on the quota page`,
	},
});
