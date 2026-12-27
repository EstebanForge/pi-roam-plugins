// The plugin's texts people read: its kind's title, its ticks, the Artifacts pane and the artifact tool's card.

import { artifactsPlugin } from "./plugin.ts";

export const messages = artifactsPlugin.messages({
	en: {
		title: "Artifacts",
		kindTitle: "Artifact",
		tickRead: "Read",
		tickWrite: "Add files",
		missingContent: "A markdown artifact needs a body.",
		badUrl: "An artifact link must be an http or https address.",
		noSignIn: "Viewing an artifact needs a person's sign-in.",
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
	},
});
