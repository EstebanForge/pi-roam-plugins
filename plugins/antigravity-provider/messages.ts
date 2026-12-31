import { formatTime } from "@earendil-works/pi-roam/v1";
import { antigravityPlugin } from "./plugin.ts";

const MOMENT: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };

export const messages = antigravityPlugin.messages({
	en: {
		kindTitle: "Antigravity",
		tickInspect: "See where the agy command is",
		checking: "Checking the agy command",
		ready: "Ready (agy ACP)",
		missing: "agy was not found on PATH",
		loggedOut: "Run `agy` in a terminal to sign in with Google",
		unknown: (detail: string) => (detail ? `Could not check agy: ${detail}` : "Could not check agy"),
		noSignIn: "Sign in by running `agy` in a terminal on the Pi's machine.",
		othersHere: "Only an owner can use Antigravity in a session where others can write.",
		noModels: "Antigravity: the agy command did not list its models.",
		details: "Details",
		checked: "Last checked",
		checkedAt: (at: number) => formatTime(at, MOMENT),
		version: "Version",
		command: "Command",
	},
});
