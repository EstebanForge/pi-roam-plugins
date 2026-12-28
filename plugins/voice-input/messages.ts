// The plugin's texts people read: the settings kind's words, the button's labels, the status chip's words, the
// preferences and every way dictation can fail.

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
		setupStarting: "Speech server starting…",
		setupUnreachable: (address: string) => `Speech server unreachable at ${address}`,
		setupMisconfigured: (problem: string) => `Speech server not set up: ${problem}`,
		setupFailed: (problem: string) => `Speech server failed: ${problem}`,
		polishNoKey: "Polish is on but no API key is set",
		prefGroup: "Voice input",
		prefPolish: "Polish transcripts",
		prefPolishHint: "Clean up what you dictate with the configured model (the transcript text is sent to it).",
		prefPrompt: "Polish prompt",
		prefPromptHint: "The proofreader instructions sent with your transcripts when polish is on.",
		prefPause: "Pause before sending",
		prefPauseHint: "How long you stop speaking before an utterance is transcribed.",
		pauseSeconds: (seconds: number) => `${seconds} s`,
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
