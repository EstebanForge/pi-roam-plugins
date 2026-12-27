import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { audioWav, concatBytes, linearResample, mergeChunks, mixDown } from "../lib/audio.ts";

describe("audio helpers", () => {
	it("merges captured chunks in order", () => {
		const merged = mergeChunks([new Float32Array([0.25, 0.5]), new Float32Array([-0.25])]);
		assert.deepEqual([...merged], [0.25, 0.5, -0.25]);
		assert.equal(mergeChunks([]).length, 0);
	});

	it("resamples by linear interpolation when offline rendering is unavailable", () => {
		const samples = new Float32Array([0, 1, 0, -1]);
		const down = linearResample(samples, 24000, 16000);
		assert.equal(down.length, 3);
		assert.deepEqual([...down], [0, 0.5, -1]);
		// An integer ratio picks every sample.
		assert.deepEqual([...linearResample(new Float32Array([0, 1, 0, -1]), 32000, 16000)], [0, 0]);
		// The same rate keeps every sample.
		assert.deepEqual([...linearResample(samples, 16000, 16000)], [0, 1, 0, -1]);
	});

	it("averages channels into one mono track", () => {
		const left = new Float32Array([1, 0]);
		const right = new Float32Array([0, 1]);
		const mono = mixDown({ numberOfChannels: 2, length: 2, getChannelData: (c) => (c === 0 ? left : right) });
		assert.deepEqual([...mono], [0.5, 0.5]);
		// A mono clip is handed back as it is.
		const one = new Float32Array([0.75]);
		assert.equal(mixDown({ numberOfChannels: 1, length: 1, getChannelData: () => one }), one);
	});

	it("writes the sidecar's canonical 44-byte s16 WAV header and samples", async () => {
		const samples = new Float32Array([0, 0.5, -0.5, 1]);
		const blob = audioWav(samples, 16000);
		assert.equal(blob.type, "audio/wav");
		const buf = Buffer.from(await blob.arrayBuffer());
		assert.equal(buf.length, 44 + samples.length * 2);
		assert.equal(buf.toString("ascii", 0, 4), "RIFF");
		assert.equal(buf.readUInt32LE(4), 36 + samples.length * 2);
		assert.equal(buf.toString("ascii", 8, 12), "WAVE");
		assert.equal(buf.toString("ascii", 12, 16), "fmt ");
		assert.equal(buf.readUInt32LE(16), 16);
		assert.equal(buf.readUInt16LE(20), 1); // PCM
		assert.equal(buf.readUInt16LE(22), 1); // mono
		assert.equal(buf.readUInt32LE(24), 16000);
		assert.equal(buf.readUInt32LE(28), 32000);
		assert.equal(buf.readUInt16LE(32), 2);
		assert.equal(buf.readUInt16LE(34), 16);
		assert.equal(buf.toString("ascii", 36, 40), "data");
		assert.equal(buf.readUInt32LE(40), samples.length * 2);
		assert.equal(buf.readInt16LE(44), 0);
		assert.equal(buf.readInt16LE(46), Math.round(0.5 * 0x7fff));
		assert.equal(buf.readInt16LE(48), Math.round(-0.5 * 0x8000));
		assert.equal(buf.readInt16LE(50), 0x7fff);
	});

	it("clamps samples past full scale", async () => {
		const blob = audioWav(new Float32Array([2, -2]), 16000);
		const buf = Buffer.from(await blob.arrayBuffer());
		assert.equal(buf.readInt16LE(44), 0x7fff);
		assert.equal(buf.readInt16LE(46), -0x8000);
	});

	it("joins byte chunks into one buffer", () => {
		const joined = concatBytes([new Uint8Array([1, 2]), new Uint8Array([3])]);
		assert.deepEqual([...joined], [1, 2, 3]);
		assert.deepEqual([...concatBytes([new Uint8Array([1, 2]), new Uint8Array([3])], 3)], [1, 2, 3]);
	});
});
