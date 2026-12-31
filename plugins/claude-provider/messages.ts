import { formatTime } from "@earendil-works/pi-roam/v1";
import { claudePlugin } from "./plugin.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = claudePlugin.messages({
	en: {
		kindTitle: "Claude",
		tickInspect: "See the Claude Code ACP adapter",
		checking: "Checking the Claude Code adapter",
		ready: "Ready (Claude Code ACP)",
		missing: "The Claude Code ACP adapter was not found",
		loggedOut: "Run `claude auth login` in a terminal to sign in",
		unknown: (detail: string) => (detail ? `Could not check Claude: ${detail}` : "Could not check Claude"),
		noSignIn: "Sign in by running `claude auth login` in a terminal on the Pi's machine.",
		othersHere: "Only an owner can use Claude in a session where others can write.",
		noModels: "Claude: the adapter did not list its models.",
		details: "Details",
		checked: "Last checked",
		checkedAt: (at: number) => formatTime(at, MOMENT),
		version: "Version",
		command: "Adapter",
	},
});
