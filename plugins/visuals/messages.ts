// The texts people read.
import { visualsPlugin } from "./plugin.ts";

export const messages = visualsPlugin.messages({
	en: {
		cannotSend: "You can't send messages here.",
		sent: "Sent",
		revise: "Revise",
		keepSent: "Keep what I sent",
		// How a session on a card is now.
		working: "Working",
		needs: "Needs you",
		answered: "New answer",
		failed: "Failed",
		// A picture or a film in an answer: the viewer's buttons, and why one isn't there.
		close: "Close",
		previous: "Previous",
		next: "Next",
		play: (name: string) => `Play: ${name}`,
		larger: (name: string) => `Larger: ${name}`,
		gone: "No longer there",
		large: "Too large to show here",
		unshown: "Can't be shown",
		denied: "Not yours to open",
		away: "Its machine can't be reached",
	},
});
