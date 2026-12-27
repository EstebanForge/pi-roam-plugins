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
const RESUME_TIMEOUT_MS = 6_000;
const FLUSH_TIMEOUT_MS = 1_500;
const LEVEL_INTERVAL_MS = 50;
const MIN_DECODED_SECONDS = 0.2;
/** How much audio before the VAD's start is kept: the recorder runs ahead of speech so its onset is never clipped. */
const PRE_ROLL_MS = 1_500;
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

/** The recorder running ahead of speech: its chunks and whether speech has begun in it. */
type Armed = { readonly rec: MediaRecorder; readonly parts: Blob[]; readonly startedAt: number; spoke: boolean };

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
	void ctx.resume().catch(() => {});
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
		await withTimeout(ctx.resume(), RESUME_TIMEOUT_MS, "context resume");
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
	} catch (e) {
		voiceLog(`session: audio graph failed: ${e instanceof Error ? e.message : String(e)}`);
		for (const track of stream.getTracks()) track.stop();
		await ctx.close().catch(() => {});
		cb.onError({ key: "audioFailed" });
		return null;
	}

	const mime = pickMime();
	const pauseMs = Math.max(300, cb.pauseMs);
	let floor = 0.004;
	let vad: VadState = VAD_IDLE;
	let armed: Armed | undefined;
	let stopped = false;
	let cancelled = false;
	let shutDown = false;
	let queue: Promise<void> = Promise.resolve();
	voiceLog("session start");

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

	const fail = (failure: DictateFailure): void => {
		voiceLog(`session: ${failure.key}${"detail" in failure ? ` ${failure.detail}` : ""}`);
		cb.onError(failure);
	};

	/** Starts a recorder ahead of speech (or right after an utterance): what it captures before the VAD's start is the
	 * pre-roll, so the first word of an utterance is never clipped by the attack window or recorder startup. */
	const arm = () => {
		if (armed !== undefined || stopped) return;
		let rec: MediaRecorder;
		try {
			rec = mime === undefined ? new MediaRecorder(stream) : new MediaRecorder(stream, { mimeType: mime });
		} catch (e) {
			voiceLog(`recorder: create failed: ${e instanceof Error ? e.message : String(e)}`);
			return;
		}
		const utterance: Armed = { rec, parts: [], startedAt: Date.now(), spoke: false };
		rec.ondataavailable = (event) => {
			if (event.data.size > 0) utterance.parts.push(event.data);
		};
		rec.onerror = () => {
			voiceLog("recorder: error");
			if (armed === utterance) armed = undefined;
			vad = VAD_IDLE;
			fail({ key: "audioFailed" });
		};
		try {
			rec.start();
			armed = utterance;
		} catch (e) {
			voiceLog(`recorder: start failed: ${e instanceof Error ? e.message : String(e)}`);
		}
	};

	/** Stops the armed recorder without emitting what it holds. */
	const dropArmed = () => {
		const utterance = armed;
		armed = undefined;
		if (utterance === undefined) return;
		utterance.rec.ondataavailable = null;
		utterance.rec.onstop = null;
		utterance.rec.onerror = null;
		try {
			utterance.rec.stop();
		} catch {
			// not started
		}
	};

	const emit = async (parts: readonly Blob[], type: string, durationMs: number): Promise<void> => {
		if (cancelled) return;
		const blob = parts.length === 0 ? undefined : new Blob(parts, { type: type || "audio/webm" });
		if (blob === undefined || blob.size === 0) {
			voiceLog(`emit: no audio (${parts.length} chunks, ${durationMs} ms)`);
			return;
		}
		let pcm: Float32Array;
		let seconds: number;
		try {
			const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
			seconds = decoded.duration;
			if (seconds < MIN_DECODED_SECONDS) {
				voiceLog(`emit: too short (${seconds.toFixed(2)} s, ${blob.size} bytes)`);
				return;
			}
			pcm = await resampleTo16k(mixDown(decoded), decoded.sampleRate);
		} catch (e) {
			voiceLog(
				`emit: decode failed: ${e instanceof Error ? e.message : String(e)} (${blob.size} bytes, ${durationMs} ms)`,
			);
			fail({ key: "audioFailed" });
			return;
		}
		if (cancelled) return;
		voiceLog(`emit: ${blob.size} bytes, ${seconds.toFixed(2)} s`);
		cb.onClip(audioWav(pcm, 16000));
	};

	const finishArmed = (send: boolean) => {
		const utterance = armed;
		armed = undefined;
		if (utterance === undefined) return;
		if (!send || !utterance.spoke) {
			// Nothing was said in it (or we are stopping): drop it without emitting.
			utterance.rec.ondataavailable = null;
			utterance.rec.onstop = null;
			utterance.rec.onerror = null;
			try {
				utterance.rec.stop();
			} catch {
				// not started
			}
			return;
		}
		const durationMs = Date.now() - utterance.startedAt;
		const type = utterance.rec.mimeType;
		// MediaRecorder with no timeslice delivers its one chunk between stop() and onstop: wait for the flush before
		// emitting, and chain the emit onto the queue now so a following shutdown() waits for it.
		const flushed = new Promise<void>((resolve) => {
			let done = false;
			const finish = () => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				resolve();
			};
			const timer = setTimeout(finish, FLUSH_TIMEOUT_MS);
			utterance.rec.onstop = finish;
			utterance.rec.onerror = finish;
			try {
				utterance.rec.stop();
			} catch {
				finish();
			}
		});
		queue = queue
			.then(() => flushed)
			.then(() => emit(utterance.parts, type, durationMs))
			.catch(() => {});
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
		floor = nextFloor(floor, rms, step.state.speaking || step.state.speechMs > 0, options.onRms);
		vad = step.state;
		if (step.event === "start") {
			voiceLog(`vad start rms=${rms.toFixed(4)} floor=${floor.toFixed(4)} on=${options.onRms.toFixed(4)}`);
			if (armed !== undefined) armed.spoke = true;
		} else if (step.event === "end") {
			voiceLog(`vad end rms=${rms.toFixed(4)} floor=${floor.toFixed(4)} off=${options.offRms.toFixed(4)}`);
			finishArmed(true);
			arm();
		} else if (
			!step.state.speaking &&
			armed !== undefined &&
			!armed.spoke &&
			Date.now() - armed.startedAt > PRE_ROLL_MS
		) {
			// Idle too long: rotate the pre-roll so an utterance never carries minutes of silence.
			finishArmed(false);
			arm();
		}
	}, LEVEL_INTERVAL_MS);
	arm();

	// The mic revoked (a call, lost audio focus): end the session instead of listening to silence forever.
	for (const track of stream.getTracks()) {
		track.addEventListener("ended", () => {
			if (stopped || cancelled) return;
			voiceLog("session: track ended");
			stopped = true;
			clearInterval(timer);
			finishArmed(true);
			void queue.then(shutdown);
		});
	}

	const shutdown = async (): Promise<void> => {
		if (shutDown) return;
		shutDown = true;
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
		voiceLog(`session stop speaking=${armed?.spoke === true} floor=${floor.toFixed(4)}`);
		finishArmed(true);
		void queue.then(shutdown);
	};

	const cancel = () => {
		if (cancelled) return;
		cancelled = true;
		stopped = true;
		clearInterval(timer);
		dropArmed();
		void shutdown();
	};

	return { stop, cancel };
}
