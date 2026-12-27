// The plugin's texts people read: the settings kind's words, the button's labels, the status chip's words and every way
// dictation can fail.

import { voiceInputPlugin } from "./plugin.ts";

export const messages = voiceInputPlugin.messages({
	en: {
		title: "Voice input",
		read: "Read",
		edit: "Edit",
		dictate: "Dictate",
		stop: "Stop dictating",
		listening: "Listening…",
		transcribing: "Transcribing…",
		improving: "Improving transcript…",
		cancel: "Cancel dictation",
		dismiss: "Dismiss",
		retry: "Dictate again",
		micUnavailable: (detail: string) => `Microphone unavailable (${detail})`,
		micUnsupported: "This browser can't record audio",
		noAudio: "No audio captured",
		audioFailed: "Audio processing failed",
		serverUnreachable: "Dictation server unreachable",
		serverError: (status: number) => `Dictation server error ${status}`,
		badResponse: "Bad dictation response",
		noSpeech: "No speech recognized",
		speechFailed: (detail: string) => `Speech recognizer failed (${detail})`,
		speechSilent: "No audio picked up",
		speechStart: "Speech recognizer could not start",
	},
});
