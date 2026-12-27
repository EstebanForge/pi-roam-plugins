import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VAD_IDLE, type VadOptions, type VadState, vadStep } from "../lib/vad.ts";

const OPTIONS: VadOptions = { onRms: 0.02, offRms: 0.012, attackMs: 100, pauseMs: 300, maxUtteranceMs: 1000 };

/** Feeds frames of 50 ms with the given rms values; returns the events seen and the final state. */
function run(frames: readonly number[]): { events: string[]; state: VadState } {
	let state = VAD_IDLE;
	const events: string[] = [];
	for (const rms of frames) {
		const step = vadStep(state, rms, 50, OPTIONS);
		state = step.state;
		if (step.event !== undefined) events.push(step.event);
	}
	return { events, state };
}

describe("voice activity detection", () => {
	it("starts an utterance after a short run of loud frames and ends it at the pause", () => {
		const { events, state } = run([0.001, 0.03, 0.03, 0.03, 0.005, 0.005, 0.005, 0.005, 0.005, 0.005]);
		assert.deepEqual(events, ["start", "end"]);
		assert.equal(state.speaking, false);
	});

	it("does not start on a single click", () => {
		const { events, state } = run([0.03, 0.001, 0.001]);
		assert.deepEqual(events, []);
		assert.equal(state.speaking, false);
	});

	it("keeps speaking through brief quiet between the thresholds (hysteresis)", () => {
		const { events, state } = run([0.03, 0.03, 0.03, 0.016, 0.016, 0.016, 0.016, 0.016, 0.016, 0.016, 0.016]);
		assert.deepEqual(events, ["start"]);
		assert.equal(state.speaking, true);
	});

	it("cuts a long utterance at the ceiling", () => {
		const loud = Array.from({ length: 25 }, () => 0.05);
		const { events } = run(loud);
		assert.deepEqual(events.slice(0, 2), ["start", "end"]);
	});
});
