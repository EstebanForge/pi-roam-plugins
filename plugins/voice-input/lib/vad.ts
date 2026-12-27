// Voice activity detection over the mic's RMS levels: a pure state machine, so the utterance boundaries are
// unit-testable without a microphone. Speech starts after a short run of loud frames; an utterance ends after `pauseMs`
// of quiet, or at `maxUtteranceMs`.

export type VadOptions = {
	/** RMS at or above which a frame counts as speech. */
	readonly onRms: number;
	/** RMS below which a frame counts as silence (hysteresis: quiet between the two keeps the state). */
	readonly offRms: number;
	/** How long speech must last to begin an utterance. */
	readonly attackMs: number;
	/** How long silence must last to end an utterance. */
	readonly pauseMs: number;
	/** An utterance is cut here at the latest. */
	readonly maxUtteranceMs: number;
};

export const VAD_DEFAULTS: VadOptions = {
	onRms: 0.02,
	offRms: 0.012,
	attackMs: 120,
	pauseMs: 800,
	maxUtteranceMs: 30_000,
};

/** The noise floor's slow moving average: updated while quiet, never while speaking or on a loud frame. */
export function nextFloor(floor: number, rms: number, speaking: boolean, onRms = 0.01): number {
	// Speech (or the attack frames before it is called speech) never lifts the floor.
	if (speaking || rms >= onRms || rms > 0.2) return floor;
	return Math.max(0.0005, Math.min(0.03, floor * 0.98 + rms * 0.02));
}

/**
 * Thresholds relative to the noise floor `floor`: microphones differ wildly (AGC, phone mics, room noise), so fixed
 * levels either never hear speech or never hear silence. Speech must stand 2.5x above the floor, silence falls 1.3x.
 */
export function thresholdsFor(floor: number, pauseMs: number): VadOptions {
	return {
		onRms: Math.max(0.01, floor * 2.5),
		offRms: Math.max(0.006, floor * 1.3),
		attackMs: 80,
		pauseMs,
		maxUtteranceMs: 30_000,
	};
}

export type VadState = {
	readonly speaking: boolean;
	readonly speechMs: number;
	readonly silenceMs: number;
	readonly utteranceMs: number;
};

export const VAD_IDLE: VadState = { speaking: false, speechMs: 0, silenceMs: 0, utteranceMs: 0 };

export type VadEvent = "start" | "end" | undefined;

/** One frame of `rms` lasting `frameMs`: the next state and whether an utterance started or ended. */
export function vadStep(
	state: VadState,
	rms: number,
	frameMs: number,
	options: VadOptions = VAD_DEFAULTS,
): { readonly state: VadState; readonly event: VadEvent } {
	if (!state.speaking) {
		const speechMs = rms >= options.onRms ? state.speechMs + frameMs : 0;
		if (speechMs >= options.attackMs) {
			return { state: { speaking: true, speechMs, silenceMs: 0, utteranceMs: 0 }, event: "start" };
		}
		return { state: { speaking: false, speechMs, silenceMs: 0, utteranceMs: 0 }, event: undefined };
	}
	const utteranceMs = state.utteranceMs + frameMs;
	const silenceMs = rms < options.offRms ? state.silenceMs + frameMs : 0;
	if (silenceMs >= options.pauseMs || utteranceMs >= options.maxUtteranceMs) {
		return { state: VAD_IDLE, event: "end" };
	}
	return { state: { speaking: true, speechMs: state.speechMs, silenceMs, utteranceMs }, event: undefined };
}
