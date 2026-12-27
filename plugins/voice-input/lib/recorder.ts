// Server dictation capture: record a clip with MediaRecorder, decode it back to samples, resample to 16 kHz mono s16
// WAV and POST it to the plugin's transcribe route (which relays to the local Parakeet sidecar). Ported from pi-couch's
// dictate-server.ts, with MediaRecorder and decodeAudioData in place of the AudioWorklet: no worklet module to serve,
// no CSP script path to add, the same wire contract.

import { audioWav, mixDown, resampleTo16k } from "./audio.ts";
import { authHeaders } from "./auth.ts";
import { playCue } from "./cues.ts";
import type { DictateFailure } from "./failures.ts";

export type RecorderCallbacks = {
	readonly transcribePath: string;
	readonly onFinal: (text: string) => void;
	readonly onError: (failure: DictateFailure) => void;
	readonly onLevel?: (rms: number) => void;
};

export type Recorder = { readonly stop: () => void; readonly cancel: () => void };

// Batch clip ceiling: 10 minutes, as pi-couch caps it. A full clip resamples to 16 kHz mono s16, about 19 MB of WAV,
// under the sidecar's 20 MB ceiling.
const MAX_SECONDS = 600;

// The permission prompt waits for the person: generous, but not forever.
const PROMPT_TIMEOUT_MS = 120_000;

// Batch Parakeet on CPU can transcribe slower than realtime near the clip ceiling; the route outwaits the worst case.
const TRANSCRIBE_TIMEOUT_MS = 900_000;

const LEVEL_INTERVAL_MS = 80;

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

/** The first recording type this browser supports, or undefined for the browser's own default. */
export function pickMime(): string | undefined {
	if (typeof MediaRecorder === "undefined") return undefined;
	for (const mime of MIME_CANDIDATES) if (MediaRecorder.isTypeSupported(mime)) return mime;
	return undefined;
}

/** `promise` or a rejection after `ms`; a value that arrives late goes to `late` (a mic stream granted after the
 * timeout is stopped, never leaked). */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string, late?: (value: T) => void): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		let done = false;
		const timer = setTimeout(() => {
			if (done) return;
			done = true;
			reject(new Error(`${label} timed out after ${ms}ms`));
		}, ms);
		promise.then(
			(value) => {
				if (done) {
					late?.(value);
					return;
				}
				done = true;
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});
}

export async function startRecorder(cb: RecorderCallbacks): Promise<Recorder | null> {
	if (
		typeof MediaRecorder === "undefined" ||
		typeof navigator === "undefined" ||
		navigator.mediaDevices?.getUserMedia === undefined
	) {
		cb.onError({ key: "micUnsupported" });
		return null;
	}
	playCue("up");
	// The context is made inside the tap's gesture so iOS may run it.
	const ctx = new AudioContext();
	let stream: MediaStream;
	try {
		stream = await withTimeout(
			navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } }),
			PROMPT_TIMEOUT_MS,
			"microphone",
			(late) => {
				for (const track of late.getTracks()) track.stop();
			},
		);
	} catch (e) {
		void ctx.close().catch(() => {});
		cb.onError({ key: "micUnavailable", detail: e instanceof DOMException ? e.name : "error" });
		return null;
	}

	let source: MediaStreamAudioSourceNode | undefined;
	let analyser: AnalyserNode | undefined;
	let levelTimer: ReturnType<typeof setInterval> | undefined;
	let capTimer: ReturnType<typeof setTimeout> | undefined;
	let recorder: MediaRecorder;
	const chunks: Blob[] = [];
	let stopped = false;
	let cancelled = false;

	const stopTracks = () => {
		for (const track of stream.getTracks()) track.stop();
	};
	const clearTimers = () => {
		if (levelTimer !== undefined) clearInterval(levelTimer);
		if (capTimer !== undefined) clearTimeout(capTimer);
		levelTimer = undefined;
		capTimer = undefined;
	};
	const closeCtx = async () => {
		try {
			await ctx.close();
		} catch {
			// already closed
		}
	};

	try {
		await ctx.resume();
		source = ctx.createMediaStreamSource(stream);
		analyser = ctx.createAnalyser();
		analyser.fftSize = 1024;
		// The analyser only runs while its graph reaches the destination; a zero-gain node keeps the mic out of the
		// speakers.
		const silence = ctx.createGain();
		silence.gain.value = 0;
		source.connect(analyser);
		analyser.connect(silence);
		silence.connect(ctx.destination);
	} catch {
		stopTracks();
		await closeCtx();
		cb.onError({ key: "audioFailed" });
		return null;
	}

	const mime = pickMime();
	try {
		recorder = mime === undefined ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType: mime });
	} catch {
		stopTracks();
		await closeCtx();
		cb.onError({ key: "audioFailed" });
		return null;
	}

	const fail = (failure: DictateFailure) => {
		if (cancelled || stopped) return;
		stopped = true;
		clearTimers();
		recorder.onstop = null;
		stopTracks();
		void closeCtx();
		cb.onError(failure);
	};

	const finish = async () => {
		clearTimers();
		stopTracks();
		playCue("down");
		if (cancelled) return;
		const blob = chunks.length === 0 ? undefined : new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
		if (blob === undefined || blob.size === 0) {
			await closeCtx();
			cb.onError({ key: "noAudio" });
			return;
		}
		let pcm: Float32Array;
		try {
			const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
			pcm = await resampleTo16k(mixDown(decoded), decoded.sampleRate);
		} catch {
			await closeCtx();
			cb.onError({ key: "audioFailed" });
			return;
		}
		await closeCtx();
		const wav = audioWav(pcm, 16000);
		let res: Response;
		try {
			res = await fetch(cb.transcribePath, {
				method: "POST",
				headers: { "Content-Type": "audio/wav", ...authHeaders() },
				body: wav,
				signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
			});
		} catch {
			cb.onError({ key: "serverUnreachable" });
			return;
		}
		if (!res.ok) {
			cb.onError({ key: "serverError", status: res.status });
			return;
		}
		const out = (await res.json().catch(() => null)) as { text?: unknown } | null;
		if (out === null || typeof out.text !== "string") {
			cb.onError({ key: "badResponse" });
			return;
		}
		const text = out.text.trim();
		if (text.length === 0) {
			cb.onError({ key: "noSpeech" });
			return;
		}
		cb.onFinal(text);
	};

	const stop = () => {
		if (stopped || cancelled) return;
		stopped = true;
		clearTimers();
		try {
			recorder.stop();
		} catch {
			void finish();
		}
	};
	const cancel = () => {
		if (cancelled) return;
		cancelled = true;
		clearTimers();
		recorder.onstop = null;
		recorder.ondataavailable = null;
		recorder.onerror = null;
		try {
			recorder.stop();
		} catch {
			// not started or already stopped
		}
		stopTracks();
		void closeCtx();
	};

	recorder.ondataavailable = (event) => {
		if (event.data.size > 0) chunks.push(event.data);
	};
	recorder.onerror = () => fail({ key: "audioFailed" });
	recorder.onstop = () => void finish();

	try {
		recorder.start();
	} catch {
		stopTracks();
		await closeCtx();
		cb.onError({ key: "audioFailed" });
		return null;
	}

	if (analyser !== undefined && cb.onLevel !== undefined) {
		const buffer = new Float32Array(analyser.fftSize);
		const level = cb.onLevel;
		levelTimer = setInterval(() => {
			if (analyser === undefined) return;
			analyser.getFloatTimeDomainData(buffer);
			let sum = 0;
			for (let i = 0; i < buffer.length; i++) sum += (buffer[i] ?? 0) * (buffer[i] ?? 0);
			level(Math.sqrt(sum / buffer.length));
		}, LEVEL_INTERVAL_MS);
	}
	capTimer = setTimeout(() => {
		stop();
	}, MAX_SECONDS * 1000);

	return { stop, cancel };
}
