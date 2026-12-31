// The texts people read, in Pi and on a lock screen.
import { notifyPlugin } from "./plugin.ts";

export const messages = notifyPlugin.messages({
	en: {
		// On the lock screen.
		severalNeed: (n: number) => `${n} need you`,
		severalDone: (n: number) => `${n} finished`,
		someNeeds: "Something needs you",
		someDone: "Something is done",
		stopped: "It stopped and needs you.",
		asks: "It has a question for you.",
		answered: "It is done.",
		works: "Notifications work",
		worksLine: "Press one to open it in Pi.",
		// The settings.
		notifications: "Notifications",
		device: "On this device",
		deviceDenied: "Blocked. Allow them for this page in the browser's settings.",
		deviceNone: "This browser can't show them.",
		deviceIosApp: "Notifications work in Pi added to your Home Screen from Safari.",
		deviceAppOld: "Update the Pi Roam app to turn on notifications.",
		deviceAdd: "Add Pi to your Home Screen first.",
		deviceGuest: "Only for people with access to all of this Pi.",
		done: "Also when it's done",
		words: "Show text on the lock screen",
		quiet: "Quiet hours",
		from: "From",
		to: "To",
		notAllowed: "Notifications weren't allowed.",
		notYet: "Pi isn't ready yet. Try again in a moment.",
		failed: "Couldn't turn on notifications. Try again.",
		// The offer.
		offer: "Get notified when Pi needs you?",
		turnOn: "Turn on",
		notNow: "Not now",
		on: "On",
		// The iPhone's way.
		addTitle: "Pi on your Home Screen",
		addWhy: "iPhones only allow notifications from there.",
		addFirst: "Add Pi",
		addFirstHow: "Copy the link below. Press Share (under ⋯ in newer Safari), then “Add to Home Screen”.",
		addSecond: "Open it and paste the link",
		addSecondHow: "The link works once, for 10 minutes.",
		copyLink: "Copy sign-in link",
		copied: "Copied",
		copyFailed: "Couldn't copy. Make a link in Settings, Sign in another device.",
		welcomeTitle: "Pi is on your Home Screen",
		welcome: "Get notified when something needs you.",
		pasteHere: "Paste your sign-in link",
		signIn: "Sign in",
		pasteWrong: "That isn't a sign-in link for this Pi.",
		// Muting.
		mute: "Mute notifications",
		unmute: "Unmute notifications",
	},
});
