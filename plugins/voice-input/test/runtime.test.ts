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
	removeCalls = 0;
	running = false;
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
		this.running = true;
		this.#state = { status: "downloading", done: 0, total: 100, problem: "" };
		this.#onChange?.();
	}
	finish(): void {
		this.running = false;
		this.#state = { status: "ready", done: 100, total: 100, problem: "" };
		this.#onChange?.();
	}
	async remove(): Promise<void> {
		this.removeCalls += 1;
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
		model!.finish();
		runtime.openOwn();
		await runtime.removeModel();
		assert.equal(own.stopped.value, true);
		assert.equal(model!.removed.value, true);
		assert.deepEqual(events, ["own.stop", "model.remove"]);
		assert.equal(runtime.modelState().status, "missing");
	});

	it("keeps a newer own process when a stale handle closes", async () => {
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
		assert.equal(first.stopped.value, true);
		assert.equal(second.stopped.value, false);
		assert.equal((await runtime.speechState(settingsOf())).address, "127.0.0.1:2");
		await runtime.closeOwn(second);
		assert.equal(second.stopped.value, true);
	});

	it("keeps own mode usable after removeModel", async () => {
		const cacheDir = tempDir();
		const owns: FakeOwn[] = [];
		const models: FakeModel[] = [];
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => {
				const own = new FakeOwn({ phase: "ready", url: `127.0.0.1:${owns.length + 1}`, problem: "" });
				owns.push(own);
				return own;
			},
			createModel: (options) => {
				const model = new FakeModel(options.onChange);
				const originalRemove = model.remove.bind(model);
				model.remove = async () => {
					rmSync(options.dir, { recursive: true, force: true });
					await originalRemove();
				};
				models.push(model);
				return model;
			},
		});
		const original = runtime.openOwn();
		readyModel(cacheDir);
		await runtime.removeModel();
		assert.equal(owns[0]!.stopped.value, true);
		assert.equal(models[0]!.removed.value, true);
		// The model is gone, not the process manager: own mode reports nomodel, not misconfigured.
		assert.deepEqual(await runtime.speechState(settingsOf()), {
			mode: "own",
			setup: { state: "nomodel", problem: "" },
			address: "",
		});
		readyModel(cacheDir);
		const ready = await runtime.speechState(settingsOf());
		assert.equal(ready.setup.state, "ready");
		assert.equal(owns.length, 2);
		assert.equal(owns[1]!.ensured.length, 1);
		// Closing the service's original handle still stops the replacement process.
		await runtime.closeOwn(original);
		assert.equal(owns[1]!.stopped.value, true);
	});

	it("does nothing while the model download is running", async () => {
		const cacheDir = tempDir();
		const own = new FakeOwn();
		const model = new FakeModel();
		model.running = true;
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => own,
			createModel: () => model,
		});
		runtime.openOwn();
		let changes = 0;
		runtime.subscribeModel(() => {
			changes += 1;
		});
		await runtime.removeModel();
		assert.equal(own.stopped.value, false);
		assert.equal(model.removed.value, false);
		assert.equal(changes, 0);
	});

	it("does not recreate the process when the service closes during a removal", async () => {
		const cacheDir = tempDir();
		let releaseRemove: (() => void) | undefined;
		let removeStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			removeStarted = resolve;
		});
		const owns: FakeOwn[] = [];
		let model: FakeModel | undefined;
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => {
				const own = new FakeOwn();
				owns.push(own);
				return own;
			},
			createModel: (options) => {
				model = new FakeModel(options.onChange);
				model.remove = async () => {
					removeStarted?.();
					await new Promise<void>((resolve) => {
						releaseRemove = resolve;
					});
				};
				return model;
			},
		});
		const handle = runtime.openOwn();
		const removing = runtime.removeModel();
		await started;
		await runtime.closeOwn(handle);
		releaseRemove?.();
		await removing;
		assert.equal(owns.length, 1);
		assert.equal(owns[0]!.stopped.value, true);
		assert.equal(model!.removeCalls, 0);
	});

	it("serializes concurrent removals", async () => {
		const cacheDir = tempDir();
		let releaseRemove: (() => void) | undefined;
		let removeStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			removeStarted = resolve;
		});
		const owns: FakeOwn[] = [];
		let model: FakeModel | undefined;
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => {
				const own = new FakeOwn();
				owns.push(own);
				return own;
			},
			createModel: (options) => {
				model = new FakeModel(options.onChange);
				const originalRemove = model.remove.bind(model);
				model.remove = async () => {
					removeStarted?.();
					await new Promise<void>((resolve) => {
						releaseRemove = resolve;
					});
					await originalRemove();
				};
				return model;
			},
		});
		runtime.openOwn();
		const first = runtime.removeModel();
		await started;
		const second = runtime.removeModel();
		releaseRemove?.();
		await Promise.all([first, second]);
		assert.equal(owns.length, 2);
		assert.equal(owns[0]!.stopped.value, true);
		assert.equal(model!.removeCalls, 1);
	});

	it("does not create a process when remove runs with no open slot", async () => {
		const cacheDir = tempDir();
		const owns: FakeOwn[] = [];
		const model = new FakeModel();
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => {
				const own = new FakeOwn();
				owns.push(own);
				return own;
			},
			createModel: () => model,
		});
		await runtime.removeModel();
		assert.equal(owns.length, 0);
		assert.equal(model.removed.value, true);
	});

	it("restores the process slot when model removal fails", async () => {
		const cacheDir = tempDir();
		const owns: FakeOwn[] = [];
		const model = new FakeModel();
		model.remove = async () => {
			throw new Error("rm failed");
		};
		const runtime = new VoiceRuntime({
			cacheDir,
			home: cacheDir,
			pluginDir: undefined,
			log: { speech: () => {}, model: () => {} },
			createOwn: () => {
				const own = new FakeOwn();
				owns.push(own);
				return own;
			},
			createModel: () => model,
		});
		const handle = runtime.openOwn();
		await assert.rejects(runtime.removeModel(), /rm failed/);
		assert.equal(owns.length, 2);
		assert.equal(owns[0]!.stopped.value, true);
		await runtime.closeOwn(handle);
		assert.equal(owns[1]!.stopped.value, true);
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
