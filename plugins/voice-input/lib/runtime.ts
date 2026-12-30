// The voice input runtime: one server generation's speech process, model download, model-change listeners and
// runtime paths (the Pi's cache and home folders and the plugin's own folder). The facet services tie their lifetimes
// to it, and the route handlers read it through its small interface instead of module-level globals.

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { VoiceInputSettings } from "../config.ts";
import { downloadOf, executableName, fetchExecutable } from "./executables.ts";
import { cacheModelDir, legacyModelDir, ModelDownload, type ModelState, modelReady } from "./models.ts";
import { bundledBinary, fetchedBinary, OwnSpeech, ownBinary, ownModelDir, type OwnState } from "./own.ts";

/** The own speech process as the runtime needs it. */
export interface OwnProcess {
	state(): OwnState;
	ensure(binary: string, modelDir: string): OwnState;
	stop(): Promise<void>;
}

/** The model download as the runtime needs it. */
export interface ModelDownloader {
	readonly running: boolean;
	state(): ModelState;
	start(): void;
	remove(): Promise<void>;
}

/** Where speech runs for `settings` now: the own process (asked to run), an address, or the browser's recognizer. */
export type SpeechState = {
	readonly mode: "own" | "service" | "speech";
	readonly setup: {
		readonly state:
			| "ready"
			| "starting"
			| "loading"
			| "nomodel"
			| "unreachable"
			| "misconfigured"
			| "failed"
			| "speech";
		readonly problem: string;
	};
	/** The loopback address to relay to ("" unless ready). */
	readonly address: string;
};

/** What the runtime is built from: the server's folders and, for tests, the process and download factories. */
export interface VoiceRuntimeOptions {
	readonly cacheDir: string;
	readonly home: string;
	readonly pluginDir: string | undefined;
	readonly log?: {
		readonly speech?: (line: string) => void;
		readonly model?: (line: string) => void;
	};
	readonly createOwn?: (log: (line: string) => void) => OwnProcess;
	readonly createModel?: (options: {
		readonly dir: string;
		readonly log: (line: string) => void;
		readonly onChange: () => void;
	}) => ModelDownloader;
}

export class VoiceRuntime {
	readonly #cacheDir: string;
	readonly #home: string;
	readonly #pluginDir: string | undefined;
	readonly #speechLog: (line: string) => void;
	readonly #modelLog: (line: string) => void;
	readonly #createOwn: (log: (line: string) => void) => OwnProcess;
	readonly #createModel: (options: {
		readonly dir: string;
		readonly log: (line: string) => void;
		readonly onChange: () => void;
	}) => ModelDownloader;
	#own: OwnProcess | undefined;
	/** The process handle the speech service opened; undefined once the service closed. */
	#ownHandle: OwnProcess | undefined;
	#removing: Promise<void> | undefined;
	#models: ModelDownloader | undefined;
	#modelsDir = "";
	readonly #modelListeners = new Set<() => void>();

	constructor(options: VoiceRuntimeOptions) {
		this.#cacheDir = options.cacheDir;
		this.#home = options.home;
		this.#pluginDir = options.pluginDir;
		this.#speechLog = options.log?.speech ?? ((line) => console.log(`[estebanforge.voiceinput speech] ${line}`));
		this.#modelLog = options.log?.model ?? ((line) => console.log(`[estebanforge.voiceinput model] ${line}`));
		this.#createOwn = options.createOwn ?? ((log) => new OwnSpeech(log));
		this.#createModel = options.createModel ?? ((modelOptions) => new ModelDownload(modelOptions));
	}

	/** Opens the own speech process (one per server generation) and makes it the current one. */
	openOwn(): OwnProcess {
		const process = this.#createOwn(this.#speechLog);
		this.#ownHandle = process;
		this.#own = process;
		return process;
	}

	/** Ends `process`. A stale handle only stops itself; the service's own handle closes the slot and any replacement. */
	async closeOwn(process: OwnProcess): Promise<void> {
		if (this.#ownHandle !== process) {
			if (this.#own === process) this.#own = undefined;
			await process.stop();
			return;
		}
		this.#ownHandle = undefined;
		const current = this.#own;
		this.#own = undefined;
		try {
			if (current !== undefined && current !== process) await current.stop();
		} finally {
			await process.stop();
		}
	}

	/** Where speech runs for `settings` now: the own process (asked to run), an address, or the browser's recognizer. */
	async speechState(settings: VoiceInputSettings): Promise<SpeechState> {
		if (settings.own) {
			let own = this.#own;
			if (own === undefined) {
				return { mode: "own", setup: { state: "misconfigured", problem: "no process manager" }, address: "" };
			}
			const binary = await this.#resolveBinary(settings.binary);
			if (binary === "") {
				return { mode: "own", setup: { state: "misconfigured", problem: "speech server binary not found" }, address: "" };
			}
			// The server may have closed or restarted while the binary resolved: use the current process, never a stale one.
			own = this.#own;
			if (own === undefined) {
				return { mode: "own", setup: { state: "misconfigured", problem: "no process manager" }, address: "" };
			}
			const model = this.#resolveModel(settings.modelDir);
			if (model.kind === "missing") {
				return { mode: "own", setup: { state: "nomodel", problem: "" }, address: "" };
			}
			if (model.kind === "misconfigured") {
				return { mode: "own", setup: { state: "misconfigured", problem: model.problem }, address: "" };
			}
			const state = own.ensure(binary, model.dir);
			if (state.phase === "ready") return { mode: "own", setup: { state: "ready", problem: "" }, address: state.url };
			if (state.phase === "starting" || state.phase === "off") {
				return { mode: "own", setup: { state: "starting", problem: "" }, address: "" };
			}
			if (state.phase === "loading") {
				return { mode: "own", setup: { state: "loading", problem: "" }, address: "" };
			}
			const misconfigured = state.problem.includes("not found");
			return {
				mode: "own",
				setup: { state: misconfigured ? "misconfigured" : "failed", problem: state.problem },
				address: "",
			};
		}
		const address = settings.sidecar.trim();
		if (address === "") return { mode: "speech", setup: { state: "speech", problem: "" }, address: "" };
		return { mode: "service", setup: { state: "ready", problem: "" }, address };
	}

	/** The model download's state now. */
	modelState(): ModelState {
		return this.#model().state();
	}

	/** Subscribes to model state changes; answers the unsubscribe. */
	subscribeModel(listener: () => void): () => void {
		this.#modelListeners.add(listener);
		return () => {
			this.#modelListeners.delete(listener);
		};
	}

	/** Starts (or joins) the model download. */
	downloadModel(): void {
		this.#model().start();
		this.#notifyModel();
	}

	/** Stops the own speech process first (its files go away under it: EBUSY on Windows), then deletes the model. The
	 * process slot stays open: a fresh process replaces the stopped one so own mode works again after a new download.
	 * Concurrent calls share one removal. */
	async removeModel(): Promise<void> {
		if (this.#removing !== undefined) return this.#removing;
		const run = this.#doRemoveModel();
		this.#removing = run;
		try {
			await run;
		} finally {
			if (this.#removing === run) this.#removing = undefined;
		}
	}

	async #doRemoveModel(): Promise<void> {
		const model = this.#model();
		if (model.running) return;
		const own = this.#own;
		this.#own = undefined;
		try {
			await own?.stop();
			// A download may have started while the process stopped: deleting then is a no-op in the model downloader.
			if (!model.running) await model.remove();
		} finally {
			// Close or restart during the awaits: only restore when the same service slot is still open and empty.
			if (this.#ownHandle !== undefined && this.#own === undefined) {
				this.#own = this.#createOwn(this.#speechLog);
			}
			this.#notifyModel();
		}
	}

	#notifyModel(): void {
		for (const listener of this.#modelListeners) listener();
	}

	#model(): ModelDownloader {
		const dir = cacheModelDir(this.#cacheDir);
		if (this.#models === undefined || this.#modelsDir !== dir) {
			this.#modelsDir = dir;
			this.#models = this.#createModel({
				dir,
				log: this.#modelLog,
				onChange: () => this.#notifyModel(),
			});
		}
		return this.#models;
	}

	/** Where the speech server binary is: the setting, the plugin's bundled bin/, a fetched copy, PATH, or ~/Apps. */
	async #resolveBinary(setting: string): Promise<string> {
		const home = this.#home !== "" ? this.#home : homedir();
		const chosen = setting.trim();
		if (chosen !== "") {
			const path = ownBinary(chosen, process.env, home);
			return existsSync(path) ? path : "";
		}
		const name = executableName();
		if (name !== undefined) {
			const bundled = bundledBinary(this.#pluginDir, name);
			if (bundled !== undefined) return bundled;
			if (this.#cacheDir !== "") {
				const cached = fetchedBinary(this.#cacheDir, name);
				const source = downloadOf(name);
				// fetchExecutable checks size and sha256, so a new pinned build replaces an old cached copy.
				if (source !== undefined && (await fetchExecutable(source, cached))) return cached;
				if (source === undefined && existsSync(cached)) return cached;
			}
		}
		const fallback = ownBinary("", process.env, home);
		return existsSync(fallback) ? fallback : "";
	}

	/** The model folder: the setting, the downloaded copy in the Pi's cache, or the legacy ~/.local/share folder. */
	#resolveModel(setting: string): { kind: "ready"; dir: string } | { kind: "missing" } | { kind: "misconfigured"; problem: string } {
		const home = this.#home !== "" ? this.#home : homedir();
		const chosen = setting.trim();
		if (chosen !== "") {
			const dir = ownModelDir(chosen, home);
			if (modelReady(dir)) return { kind: "ready", dir };
			return { kind: "misconfigured", problem: `model folder not found or incomplete: ${dir}` };
		}
		if (this.#cacheDir !== "") {
			const cached = cacheModelDir(this.#cacheDir);
			if (modelReady(cached)) return { kind: "ready", dir: cached };
		}
		const legacy = legacyModelDir(home);
		if (modelReady(legacy)) return { kind: "ready", dir: legacy };
		return { kind: "missing" };
	}
}
