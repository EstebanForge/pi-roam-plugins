import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { DEFAULTS, type VoiceInputSettings } from "../config.ts";
import { cacheModelDir, MODEL_FILES, type ModelState } from "../lib/models.ts";
import { OWN_OFF, type OwnState } from "../lib/own.ts";
import { type ModelDownloader, type OwnProcess, VoiceRuntime } from "../lib/runtime.ts";

const tempDirs: string[] = [];
function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "voice-runtime-"));
	tempDirs.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Sparse model files of the exact sizes the model check reads, in the cache folder of `cacheDir`. */
function readyModel(cacheDir: string): string {
	const dir = cacheModelDir(cacheDir);
	mkdirSync(dir, { recursive: true });
	for (const file of MODEL_FILES) {
		const path = join(dir, file.name);
		writeFileSync(path, "");
		truncateSync(path, file.size);
	}
	return dir;
}

class FakeOwn implements OwnProcess {
	readonly stopped = { value: false };
	readonly ensured: { binary: string; modelDir: string }[] = [];
	readonly #state: OwnState;
	constructor(state: OwnState = OWN_OFF) {
		this.#state = state;
	}
	state(): OwnState {
		return this.#state;
	}
	ensure(binary: string, modelDir: string): OwnState {
		this.ensured.push({ binary, modelDir });
		return this.#state;
	}
	async stop(): Promise<void> {
		this.stopped.value = true;
	}
}

class FakeModel implements ModelDownloader {
	readonly removed = { value: false };
	started = 0;
	#state: ModelState = { status: "missing", done: 0, total: 100, problem: "" };
	readonly #onChange: (() => void) | undefined;
	constructor(onChange?: () => void) {
		this.#onChange = onChange;
	}
	state(): ModelState {
		return this.#state;
	}
	start(): void {
		this.started += 1;
		this.#state = { status: "downloading", done: 0, total: 100, problem: "" };
		this.#onChange?.();
	}
	async remove(): Promise<void> {
		this.removed.value = true;
		this.#state = { status: "missing", done: 0, total: 100, problem: "" };
		this.#onChange?.();
	}
	/** Reports progress like the real download does. */
	progress(done: number): void {
		this.#state = { ...this.#state, done };
		this.#onChange?.();
	}
}

const settingsOf = (over: Partial<VoiceInputSettings> = {}): VoiceInputSettings => ({
	...DEFAULTS,
	own: true,
	binary: process.execPath,
	modelDir: "",
	...over,
});

describe("voice runtime", () => {
	it("runs the own process with the resolved binary and model folder", async () => {
		const cacheDir = tempDir();
		const modelDir = readyModel(cacheDir);
		const own = new FakeOwn({ phase: "ready", url: "127.0.0.1:9999", problem: "" });
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => own,
		});
		const opened = runtime.openOwn();
		assert.equal(opened, own);
		const state = await runtime.speechState(settingsOf());
		assert.deepEqual(state, { mode: "own", setup: { state: "ready", problem: "" }, address: "127.0.0.1:9999" });
		assert.deepEqual(own.ensured, [{ binary: process.execPath, modelDir }]);
	});

	it("explains a missing own process and a missing model", async () => {
		const cacheDir = tempDir();
		const noProcess = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
		});
		assert.deepEqual(await noProcess.speechState(settingsOf()), {
			mode: "own",
			setup: { state: "misconfigured", problem: "no process manager" },
			address: "",
		});
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => new FakeOwn(),
		});
		runtime.openOwn();
		assert.deepEqual(await runtime.speechState(settingsOf()), {
			mode: "own",
			setup: { state: "nomodel", problem: "" },
			address: "",
		});
	});

	it("forgets the own process after closeOwn", async () => {
		const cacheDir = tempDir();
		const own = new FakeOwn();
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => own,
		});
		const opened = runtime.openOwn();
		await runtime.closeOwn(opened);
		assert.equal(own.stopped.value, true);
		assert.deepEqual(await runtime.speechState(settingsOf()), {
			mode: "own",
			setup: { state: "misconfigured", problem: "no process manager" },
			address: "",
		});
	});

	it("serves the model state, forwards changes and stops the own process before removing", async () => {
		const cacheDir = tempDir();
		const events: string[] = [];
		let model: FakeModel | undefined;
		const own = new FakeOwn();
		const originalStop = own.stop.bind(own);
		own.stop = async () => {
			events.push("own.stop");
			await originalStop();
		};
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => own,
			createModel: (options) => {
				model = new FakeModel(options.onChange);
				const originalRemove = model.remove.bind(model);
				model.remove = async () => {
					events.push("model.remove");
					await originalRemove();
				};
				return model;
			},
		});
		assert.equal(runtime.modelState().status, "missing");
		let changes = 0;
		const unsubscribe = runtime.subscribeModel(() => {
			changes += 1;
		});
		runtime.downloadModel();
		assert.equal(model!.started, 1);
		assert.equal(runtime.modelState().status, "downloading");
		const afterStart = changes;
		model!.progress(50);
		assert.equal(runtime.modelState().done, 50);
		assert.ok(changes > afterStart);
		unsubscribe();
		const afterUnsubscribe = changes;
		model!.progress(75);
		assert.equal(changes, afterUnsubscribe);
		runtime.openOwn();
		await runtime.removeModel();
		assert.equal(own.stopped.value, true);
		assert.equal(model!.removed.value, true);
		assert.deepEqual(events, ["own.stop", "model.remove"]);
		assert.equal(runtime.modelState().status, "missing");
	});

	it("keeps a newer own process when an older one closes", async () => {
		const cacheDir = tempDir();
		readyModel(cacheDir);
		const first = new FakeOwn({ phase: "ready", url: "127.0.0.1:1", problem: "" });
		const second = new FakeOwn({ phase: "ready", url: "127.0.0.1:2", problem: "" });
		const processes = [first, second];
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => processes.shift()!,
		});
		runtime.openOwn();
		runtime.openOwn();
		await runtime.closeOwn(first);
		const state = await runtime.speechState(settingsOf());
		assert.equal(state.address, "127.0.0.1:2");
		assert.equal(second.ensured.length, 1);
		assert.equal(first.ensured.length, 0);
		await runtime.closeOwn(second);
		assert.deepEqual(await runtime.speechState(settingsOf()), {
			mode: "own",
			setup: { state: "misconfigured", problem: "no process manager" },
			address: "",
		});
	});

	it("reports service and browser speech modes when own is off", async () => {
		const cacheDir = tempDir();
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
		});
		assert.deepEqual(await runtime.speechState(settingsOf({ own: false, sidecar: "127.0.0.1:1234" })), {
			mode: "service",
			setup: { state: "ready", problem: "" },
			address: "127.0.0.1:1234",
		});
		assert.deepEqual(await runtime.speechState(settingsOf({ own: false, sidecar: "" })), {
			mode: "speech",
			setup: { state: "speech", problem: "" },
			address: "",
		});
	});
});
