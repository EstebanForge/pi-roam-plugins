import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { DictateController } from "../lib/controller.ts";
import type { SessionCallbacks, VoiceSession } from "../lib/session.ts";
import { PROBE_PATH, TRANSCRIBE_PATH, workspaceRoute } from "../own.ts";

const globals = globalThis as { fetch?: unknown };
const savedFetch = globals.fetch;

afterEach(() => {
	globals.fetch = savedFetch;
});

const PROBE_OK = { mode: "own", setup: { state: "ready", problem: "" }, key: true };

describe("composer controller", () => {
	it("names the workspace on every route", () => {
		assert.equal(workspaceRoute(PROBE_PATH, "w 1"), `${PROBE_PATH}?workspace=w%201`);
		assert.equal(workspaceRoute(TRANSCRIBE_PATH, "w1"), `${TRANSCRIBE_PATH}?workspace=w1`);
	});

	it("streams utterances: probes, transcribes each clip, polishes and inserts", async () => {
		const urls: string[] = [];
		globals.fetch = async (url: string, init?: RequestInit) => {
			urls.push(url);
			if (url.includes("/probe")) return { ok: true, json: async () => PROBE_OK } as unknown as Response;
			if (url.includes("/transcribe"))
				return { ok: true, json: async () => ({ text: "hola" }) } as unknown as Response;
			if (url.includes("/polish")) {
				const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
				return { ok: true, json: async () => ({ text: `${body.text ?? ""} mundo` }) } as unknown as Response;
			}
			throw new Error(`unexpected ${url}`);
		};
		let callbacks: SessionCallbacks | undefined;
		const session: VoiceSession = { stop: () => {}, cancel: () => {} };
		const controller = new DictateController(
			() => {},
			"w1",
			async (cb) => {
				callbacks = cb;
				return session;
			},
		);
		const inserted: string[] = [];
		controller.bind({
			insert: (text) => inserted.push(text),
			focus: () => {},
			polish: true,
			polishWhen: "utterance",
			pauseMs: 800,
		});
		controller.toggle();
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.equal(controller.getSnapshot().listening, true);
		assert.ok(callbacks !== undefined, "the session started");
		callbacks.onClip(new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.deepEqual(inserted, ["hola mundo"]);
		assert.equal(controller.getSnapshot().busy, undefined);
		assert.equal(controller.getSnapshot().listening, true);
		assert.equal(
			urls.some((url) => url === `${PROBE_PATH}?workspace=w1`),
			true,
		);
		assert.equal(urls.includes(`${TRANSCRIBE_PATH}?workspace=w1`), true);
		controller.toggle();
		assert.equal(controller.getSnapshot().listening, false);
		controller.release();
	});

	it("keeps phrases raw until stop in 'end' mode, then polishes the whole text once", async () => {
		const polishes: string[] = [];
		let clips = 0;
		globals.fetch = async (url: string, init?: RequestInit) => {
			if (url.includes("/probe")) return { ok: true, json: async () => PROBE_OK } as unknown as Response;
			if (url.includes("/transcribe")) {
				clips += 1;
				return { ok: true, json: async () => ({ text: clips === 1 ? "hola" : "amigo" }) } as unknown as Response;
			}
			if (url.includes("/polish")) {
				const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
				polishes.push(body.text ?? "");
				return { ok: true, json: async () => ({ text: "Hola, amigo." }) } as unknown as Response;
			}
			throw new Error(`unexpected ${url}`);
		};
		let callbacks: SessionCallbacks | undefined;
		const controller = new DictateController(
			() => {},
			"w1",
			async (cb) => {
				callbacks = cb;
				return { stop: () => {}, cancel: () => {} };
			},
		);
		const inserted: string[] = [];
		controller.bind({
			insert: (text) => inserted.push(text),
			focus: () => {},
			polish: true,
			polishWhen: "end",
			pauseMs: 800,
		});
		controller.toggle();
		await new Promise((resolve) => setTimeout(resolve, 0));
		callbacks?.onClip(new Blob([new Uint8Array([1])], { type: "audio/wav" }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		callbacks?.onClip(new Blob([new Uint8Array([2])], { type: "audio/wav" }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.deepEqual(inserted, []);
		assert.equal(controller.getSnapshot().heard, 2);
		assert.deepEqual(polishes, []);
		controller.toggle();
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.deepEqual(polishes, ["hola amigo"]);
		assert.deepEqual(inserted, ["Hola, amigo."]);
		assert.equal(controller.getSnapshot().heard, 0);
		controller.release();
	});

	it("fails on an error status and forgets the failure on dismiss", async () => {
		globals.fetch = async (url: string) => {
			if (url.includes("/probe")) return { ok: true, json: async () => PROBE_OK } as unknown as Response;
			return { ok: false, status: 503, text: async () => "speech server failed" } as unknown as Response;
		};
		let callbacks: SessionCallbacks | undefined;
		const controller = new DictateController(
			() => {},
			"w1",
			async (cb) => {
				callbacks = cb;
				return { stop: () => {}, cancel: () => {} };
			},
		);
		controller.bind({ insert: () => {}, focus: () => {}, polish: false, polishWhen: "end", pauseMs: 800 });
		controller.toggle();
		await new Promise((resolve) => setTimeout(resolve, 0));
		callbacks?.onClip(new Blob([new Uint8Array([1])], { type: "audio/wav" }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		assert.deepEqual(controller.getSnapshot().failure, { key: "serverError", status: 503 });
		controller.dismiss();
		assert.equal(controller.getSnapshot().failure, undefined);
		controller.release();
	});
});
