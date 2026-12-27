// Web Speech dictation: the browser's own recognizer, used only when no sidecar is configured (the Pi's server is the
// preferred engine: it keeps the audio on the machine). Ported from pi-couch's dictate.ts web path; pi-couch's Android
// native bridge belongs to its own shell and has no counterpart here. Finals commit into the draft; interim results are
// deliberately ignored. A mic-less engine can start() and then never fire anything, so a watchdog turns silence into a
// failure.

import type { DictateFailure } from "./failures.ts";

type RecognitionLike = {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	start: () => void;
	stop: () => void;
	onresult: ((e: SpeechEventLike) => void) | null;
	onerror: ((e: { error?: string }) => void) | null;
	onend: (() => void) | null;
};
type RecognitionCtor = new () => RecognitionLike;
type SpeechEventLike = {
	resultIndex: number;
	results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};

export type SpeechCallbacks = {
	readonly onFinal: (text: string) => void;
	readonly onEnd: () => void;
	readonly onError: (failure: DictateFailure) => void;
};
export type Speech = { readonly stop: () => void };

const SILENCE_MS = 15_000; // long enough for a permission prompt

function ctor(): RecognitionCtor | undefined {
	if (typeof window === "undefined") return undefined;
	const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
	return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function speechSupported(): boolean {
	return ctor() !== undefined;
}

export function startSpeech(cb: SpeechCallbacks): Speech | null {
	const Ctor = ctor();
	if (Ctor === undefined) {
		cb.onError({ key: "speechStart" });
		return null;
	}
	const rec = new Ctor();
	rec.lang = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en";
	rec.continuous = true;
	rec.interimResults = true;
	let alive = true;
	let heardAnything = false;
	const finish = () => {
		alive = false;
		clearTimeout(watchdog);
		rec.onresult = rec.onerror = rec.onend = null;
	};
	const watchdog = setTimeout(() => {
		if (!alive) return;
		if (heardAnything) return; // engine alive, just quiet
		finish();
		try {
			rec.stop();
		} catch {
			// already dead
		}
		cb.onError({ key: "speechSilent" });
	}, SILENCE_MS);
	rec.onresult = (e) => {
		for (let i = e.resultIndex; i < e.results.length; i++) {
			const r = e.results[i];
			if (r === undefined) continue;
			// Empty transcripts (some engines emit periodic empty interim results with no microphone) are not activity:
			// the silence watchdog must keep counting.
			if (r[0].transcript.trim()) {
				heardAnything = true;
				if (r.isFinal) cb.onFinal(r[0].transcript.trim());
			}
		}
	};
	rec.onerror = (e) => {
		if (!alive) return;
		finish();
		cb.onError({ key: "speechFailed", detail: e.error ?? "error" });
	};
	rec.onend = () => {
		if (!alive) return;
		finish();
		cb.onEnd();
	};
	try {
		rec.start();
	} catch {
		clearTimeout(watchdog);
		cb.onError({ key: "speechStart" });
		return null;
	}
	return {
		stop: () => {
			if (!alive) return;
			// An explicit stop flushes a final result before onend: keep the handlers attached for that flush.
			clearTimeout(watchdog);
			const closed = () => {
				if (alive) finish();
			};
			const timer = setTimeout(closed, 1_500);
			rec.onend = () => {
				clearTimeout(timer);
				if (alive) finish();
			};
			rec.onerror = () => {
				clearTimeout(timer);
				if (alive) finish();
			};
			try {
				rec.stop();
			} catch {
				clearTimeout(timer);
				closed();
			}
		},
	};
}
