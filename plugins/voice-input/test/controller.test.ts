import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { DictateController } from "../lib/controller.ts";
import type { Recorder, RecorderCallbacks } from "../lib/recorder.ts";
import { PROBE_PATH, TRANSCRIBE_PATH, workspaceRoute } from "../own.ts";

const globals = globalThis as { fetch?: unknown };
const savedFetch = globals.fetch;

afterEach(() => {
	globals.fetch = savedFetch;
});

describe("composer controller routes", () => {
	it("names the workspace on every route", () => {
		assert.equal(workspaceRoute(PROBE_PATH, "w 1"), `${PROBE_PATH}?workspace=w%201`);
		assert.equal(workspaceRoute(TRANSCRIBE_PATH, "w1"), `${TRANSCRIBE_PATH}?workspace=w1`);
	});

	it("probes and transcribes in the composer's workspace, then inserts the transcript", async () => {
		const urls: string[] = [];
		globals.fetch = async (url: string) => {
			urls.push(url);
			return {
				ok: true,
				json: async () => ({ configured: true, healthy: true, enhance: false }),
			} as unknown as Response;
		};
		let callbacks: RecorderCallbacks | undefined;
		const recorder: Recorder = { stop: () => {}, cancel: () => {} };
		const controller = new DictateController(
			() => {},
			"w1",
			async (cb) => {
				callbacks = cb;
				return recorder;
			},
		);
		const inserted: string[] = [];
		controller.bind({ insert: (text) => inserted.push(text), focus: () => {} });
		controller.toggle();
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.ok(callbacks !== undefined, "the recorder started");
		assert.equal(callbacks.transcribePath, `${TRANSCRIBE_PATH}?workspace=w1`);
		assert.equal(
			urls.some((url) => url === `${PROBE_PATH}?workspace=w1`),
			true,
		);
		controller.toggle();
		assert.equal(controller.getSnapshot().phase.kind, "transcribing");
		callbacks.onFinal("hola mundo");
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.deepEqual(inserted, ["hola mundo"]);
		assert.equal(controller.getSnapshot().phase.kind, "off");
		controller.release();
	});
});
