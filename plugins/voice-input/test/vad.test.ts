import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextFloor, thresholdsFor, VAD_IDLE, type VadOptions, type VadState, vadStep } from "../lib/vad.ts";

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

	it("tracks a noisy room's floor and sets thresholds above it", () => {
		let floor = 0.004;
		for (let i = 0; i < 200; i++) floor = nextFloor(floor, 0.03, false, 0.1);
		assert.ok(floor > 0.025 && floor < 0.031, `floor tracked to ${floor}`);
		const noisy = thresholdsFor(floor, 800);
		assert.ok(noisy.onRms > 0.03 * 2, "speech must stand well above a noisy floor");
		assert.ok(noisy.offRms > 0.03 && noisy.offRms < noisy.onRms, "silence sits above the floor, below speech");
		// A quiet room keeps the absolute floors so a whisper still counts as speech.
		const quiet = thresholdsFor(0.001, 800);
		assert.equal(quiet.onRms, 0.01);
		assert.equal(quiet.offRms, 0.006);
		// Never updated while speaking, on a loud frame, or on a frame at or above the speech threshold (attack frames).
		assert.equal(nextFloor(0.02, 0.15, true), 0.02);
		assert.equal(nextFloor(0.02, 0.5, false, 0.01), 0.02);
		assert.equal(nextFloor(0.02, 0.03, false, 0.02), 0.02);
		// Quiet frames below the speech threshold still lift it slowly.
		assert.ok(nextFloor(0.01, 0.03, false, 0.1) > 0.01);
	});
});
