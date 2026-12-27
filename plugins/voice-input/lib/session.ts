// Streaming capture for voice mode: one microphone stream stays open while the person speaks; a local VAD over the
// analyser's RMS cuts each utterance at a pause, and every utterance is decoded, resampled to 16 kHz mono s16 WAV and
// handed over (onClip) while the microphone keeps listening. Re-cut from pi-couch's capture pipeline around utterances
// instead of one clip per tap.

import { audioWav, mixDown, resampleTo16k } from "./audio.ts";
import { playCue } from "./cues.ts";
import type { DictateFailure } from "./failures.ts";
import { voiceLog } from "./log.ts";
import { nextFloor, thresholdsFor, VAD_IDLE, type VadState, vadStep } from "./vad.ts";

const PROMPT_TIMEOUT_MS = 120_000;
const LEVEL_INTERVAL_MS = 50;
const MIN_UTTERANCE_MS = 300;
const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export type SessionCallbacks = {
	/** Silence (ms) that ends an utterance. */
	readonly pauseMs: number;
	readonly onClip: (wav: Blob) => void;
	readonly onLevel?: (rms: number) => void;
	readonly onError: (failure: DictateFailure) => void;
	/** The session ended (after stop's last utterance was handed over, or on an error). */
	readonly onEnd: () => void;
};

export type VoiceSession = { readonly stop: () => void; readonly cancel: () => void };

function pickMime(): string | undefined {
	if (typeof MediaRecorder === "undefined") return undefined;
	for (const mime of MIME_CANDIDATES) if (MediaRecorder.isTypeSupported(mime)) return mime;
	return undefined;
}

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

export async function startSession(cb: SessionCallbacks): Promise<VoiceSession | null> {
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

	let analyser: AnalyserNode;
	try {
		await ctx.resume();
		const source = ctx.createMediaStreamSource(stream);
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
		for (const track of stream.getTracks()) track.stop();
		await ctx.close().catch(() => {});
		cb.onError({ key: "audioFailed" });
		return null;
	}

	const mime = pickMime();
	const pauseMs = Math.max(300, cb.pauseMs);
	let floor = 0.004;
	let vad: VadState = VAD_IDLE;
	voiceLog("session start");
	let recorder: MediaRecorder | undefined;
	let chunks: Blob[] = [];
	let startedAt = 0;
	let stopped = false;
	let cancelled = false;
	let queue: Promise<void> = Promise.resolve();

	const stopTracks = () => {
		for (const track of stream.getTracks()) track.stop();
	};
	const closeCtx = async () => {
		try {
			await ctx.close();
		} catch {
			// already closed
		}
	};

	const startUtterance = () => {
		if (recorder !== undefined || stopped) return;
		chunks = [];
		startedAt = Date.now();
		try {
			recorder = mime === undefined ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType: mime });
		} catch {
			recorder = undefined;
			return;
		}
		const rec = recorder;
		rec.ondataavailable = (event) => {
			if (event.data.size > 0) chunks.push(event.data);
		};
		rec.onerror = () => {
			if (recorder === rec) recorder = undefined;
			chunks = [];
		};
		try {
			rec.start();
		} catch {
			recorder = undefined;
		}
	};

	const emit = async (parts: readonly Blob[], type: string, durationMs: number): Promise<void> => {
		if (cancelled || durationMs < MIN_UTTERANCE_MS) return;
		const blob = parts.length === 0 ? undefined : new Blob(parts, { type: type || "audio/webm" });
		if (blob === undefined || blob.size === 0) return;
		try {
			const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
			const pcm = await resampleTo16k(mixDown(decoded), decoded.sampleRate);
			if (cancelled) return;
			cb.onClip(audioWav(pcm, 16000));
		} catch {
			if (!cancelled) cb.onError({ key: "audioFailed" });
		}
	};

	const finishUtterance = () => {
		const rec = recorder;
		recorder = undefined;
		if (rec === undefined) return;
		const parts = chunks;
		chunks = [];
		const durationMs = Date.now() - startedAt;
		const type = rec.mimeType;
		rec.ondataavailable = null;
		rec.onstop = () => {
			queue = queue.then(() => emit(parts, type, durationMs));
		};
		try {
			rec.stop();
		} catch {
			queue = queue.then(() => emit(parts, type, durationMs));
		}
	};

	const buffer = new Float32Array(analyser.fftSize);
	const timer = setInterval(() => {
		if (stopped) return;
		analyser.getFloatTimeDomainData(buffer);
		let sum = 0;
		for (let i = 0; i < buffer.length; i++) sum += (buffer[i] ?? 0) * (buffer[i] ?? 0);
		const rms = Math.sqrt(sum / buffer.length);
		cb.onLevel?.(rms);
		const options = thresholdsFor(floor, pauseMs);
		const step = vadStep(vad, rms, LEVEL_INTERVAL_MS, options);
		floor = nextFloor(floor, rms, step.state.speaking);
		vad = step.state;
		if (step.event === "start") {
			voiceLog(`vad start rms=${rms.toFixed(4)} floor=${floor.toFixed(4)} on=${options.onRms.toFixed(4)}`);
			startUtterance();
		} else if (step.event === "end") {
			voiceLog(`vad end rms=${rms.toFixed(4)} floor=${floor.toFixed(4)} off=${options.offRms.toFixed(4)}`);
			finishUtterance();
		}
	}, LEVEL_INTERVAL_MS);

	const shutdown = async (): Promise<void> => {
		clearInterval(timer);
		playCue("down");
		stopTracks();
		await closeCtx();
		cb.onEnd();
	};

	const stop = () => {
		if (stopped) return;
		stopped = true;
		clearInterval(timer);
		voiceLog(`session stop speaking=${recorder !== undefined} floor=${floor.toFixed(4)}`);
		finishUtterance();
		void queue.then(shutdown);
	};

	const cancel = () => {
		if (cancelled) return;
		cancelled = true;
		stopped = true;
		clearInterval(timer);
		const rec = recorder;
		recorder = undefined;
		chunks = [];
		if (rec !== undefined) {
			rec.onstop = null;
			rec.ondataavailable = null;
			rec.onerror = null;
			try {
				rec.stop();
			} catch {
				// not started
			}
		}
		void shutdown();
	};

	return { stop, cancel };
}
