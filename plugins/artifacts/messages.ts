// The plugin's texts people read: its legacy kind's ticks, the Artifacts pane and the artifact tool's card.

import { artifactsPlugin } from "./plugin.ts";

/** The Send to Agent labels, exported for the shared component's `t` type. */
export const sendLabels = {
	paneSendTitle: "Send to Agent",
	paneSendNote: "Optional note",
	paneSendAction: "Send",
	paneSendChat: "Post to chat",
	paneSendChatHint: "Chat doesn't start a turn. The agent can read it with the next message.",
	paneSendHint:
		"Everyone who can read this conversation can see the message. Check for private details before sending.",
	paneSendMissing: "Select something to share, then reopen this preview.",
	paneSendTruncated: "Only the excerpt shown will be sent.",
} as const;

export const messages = artifactsPlugin.messages({
	en: {
		title: "Artifacts",
		settingsTitle: "Artifacts settings",
		tickRead: "Read",
		tickWrite: "Add files",
		tickEdit: "Change settings",
		missingContent: "A markdown artifact needs a body.",
		badUrl: "An artifact link must be an http or https address.",
		noSignIn: "Viewing an artifact needs a person's sign-in.",
		notPresent: "You can't see this session's artifacts.",
		empty: "No artifacts yet.",
		emptyHint: "Artifacts the agent declares with the artifact tool show here.",
		back: "Back to artifacts",
		loading: "Loading…",
		missingFile: "This artifact has no stored file.",
		missingFiles: "This artifact has no stored images.",
		previous: "Previous image",
		next: "Next image",
		counter: (n: number, total: number) => `${n} of ${total}`,
		kindMarkdown: "Markdown",
		kindHtml: "HTML",
		kindImages: "Images",
		kindUrl: "Link",
		cardPresented: "Presented an artifact",
		cardPresentedTitle: (title: string) => `Presented ${title}`,
		cardPresenting: "Presenting an artifact",
		cardPresentingTitle: (title: string) => `Presenting ${title}`,
		cardFailed: "Artifact not presented",
		allowNetworkOnly: "allowNetwork applies to HTML artifacts only.",
		openArtifact: (title: string) => `Open artifact: ${title}`,
		openArtifactFallback: "Open artifact",
		sendSource: (title: string) => `Artifact: ${title}`,
		...sendLabels,
		// Drawing in answers and the pictures in them (the visual answers engine).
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
		picPrevious: "Previous",
		picNext: "Next",
		play: (name: string) => `Play: ${name}`,
		larger: (name: string) => `Larger: ${name}`,
		gone: "No longer there",
		large: "Too large to show here",
		unshown: "Can't be shown",
		denied: "Not yours to open",
		away: "Its machine can't be reached",
	},
});
