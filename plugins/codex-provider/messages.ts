import { formatTime } from "@earendil-works/pi-roam/v1";
import { codexPlugin } from "./plugin.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = codexPlugin.messages({
	en: {
		kindTitle: "Codex",
		tickInspect: "See the Codex ACP adapter",
		checking: "Checking the Codex adapter",
		ready: "Ready (Codex ACP)",
		missing: "The Codex ACP adapter was not found",
		loggedOut: "Run `codex login` in a terminal to sign in",
		unknown: (detail: string) => (detail ? `Could not check Codex: ${detail}` : "Could not check Codex"),
		noSignIn: "Sign in by running `codex login` in a terminal on the Pi's machine.",
		othersHere: "Only an owner can use Codex in a session where others can write.",
		noModels: "Codex: the adapter did not list its models.",
		details: "Details",
		checked: "Last checked",
		checkedAt: (at: number) => formatTime(at, MOMENT),
		version: "Version",
		command: "Adapter",
	},
});
