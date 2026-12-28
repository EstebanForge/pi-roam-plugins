// The speech server as the plugin's own process: the dictate sidecar (sherpa-onnx Parakeet) spawned by the Pi's
// server, loopback-only on a free port, ended when the Pi ends (its standard input closes), started again with a
// doubling backoff should it die. One process at a time; a change of its binary or model folder restarts it.
//
// Ported from badlogic/pi-roam-voice's own-process.ts: an allowlist of the environment (never the Pi's own secrets),
// stdin held open as the parent's leash, healthz polled until ready.

import { type ChildProcess, spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";

const START_MS = 30_000;
const POLL_MS = 250;
const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 60_000;
const STEADY_MS = 60_000;

/** What of the Pi's environment the server gets: what a system or a network needs, never the Pi's own secrets. */
const PASSED =
	/^(SystemRoot|windir|TEMP|TMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|https?_proxy|no_proxy|all_proxy|PATH)$/i;

export type OwnState = {
	readonly phase: "off" | "starting" | "loading" | "ready" | "failed";
	/** Its loopback address ("127.0.0.1:<port>") while ready or starting. */
	readonly url: string;
	/** Why it failed (English: a log and a status detail, not a translated sentence). */
	readonly problem: string;
};

export const OWN_OFF: OwnState = { phase: "off", url: "", problem: "" };

function isFile(path: string): boolean {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}

/** The bundled binary in the plugin's `bin/` (present in the packaged plugin and in a local build). */
export function bundledBinary(pluginDir: string | undefined, name: string): string | undefined {
	if (pluginDir === undefined || pluginDir === "") return undefined;
	const candidate = join(pluginDir, "bin", name);
	return isFile(candidate) ? candidate : undefined;
}

/** Where a binary fetched from the release branch is kept (the Pi's cache folder, by name). */
export function fetchedBinary(cacheDir: string, name: string): string {
	return join(cacheDir, "estebanforge.voiceinput", "bin", name);
}

/** The binary: the setting when given, else `dictate-sidecar` on PATH, else the author's `~/Apps` layout. */
export function ownBinary(setting: string, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
	const chosen = setting.trim();
	if (chosen !== "") return isAbsolute(chosen) ? chosen : join(home, chosen.replace(/^~\//, ""));
	const name = process.platform === "win32" ? "dictate-sidecar.exe" : "dictate-sidecar";
	for (const folder of (env.PATH ?? "").split(delimiter)) {
		if (folder === "") continue;
		const candidate = join(folder, name);
		if (isFile(candidate)) return candidate;
	}
	return join(home, "Apps", "sherpa-onnx", "dictate-sidecar", name);
}

/** The model folder: the setting when given, else the author's `~/.local/share/sherpa-onnx` layout. */
export function ownModelDir(setting: string, home: string = homedir()): string {
	const chosen = setting.trim();
	if (chosen !== "") return chosen.startsWith("~/") ? join(home, chosen.slice(2)) : chosen;
	return join(home, ".local", "share", "sherpa-onnx", "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8");
}

/**
 * What `url`'s /healthz says: `ready` (`{"ready":true}`, or a plain `ok` from an older sidecar), `loading`
 * (`{"ready":false}`: the process listens while the model warms), or `down` (no answer, or not 200).
 */
export function ownHealth(url: string, timeoutMs = 800): Promise<"ready" | "loading" | "down"> {
	return new Promise<"ready" | "loading" | "down">((resolve) => {
		const req = http.get(
			new URL("/healthz", url.startsWith("http") ? url : `http://${url}`),
			{ timeout: timeoutMs },
			(res) => {
				if (res.statusCode !== 200) {
					res.resume();
					resolve("down");
					return;
				}
				let body = "";
				res.setEncoding("utf8");
				res.on("data", (chunk: string) => {
					if (body.length < 512) body += chunk;
				});
				res.on("end", () => {
					const text = body.trim();
					if (text === "") {
						resolve("ready");
						return;
					}
					try {
						const parsed = JSON.parse(text) as { ready?: unknown };
						resolve(parsed.ready === false ? "loading" : "ready");
					} catch {
						resolve("ready");
					}
				});
				res.on("error", () => resolve("down"));
			},
		);
		req.on("timeout", () => {
			req.destroy();
			resolve("down");
		});
		req.on("error", () => resolve("down"));
	});
}

/** A free loopback port. */
function freePort(): Promise<number> {
	return new Promise<number>((resolve, reject) => {
		const probe = http.createServer();
		probe.on("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			const port = typeof address === "object" && address !== null ? address.port : 0;
			probe.close(() => (port > 0 ? resolve(port) : reject(new Error("no free port"))));
		});
	});
}

function childEnv(): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) if (PASSED.test(key)) out[key] = value;
	return out;
}

export class OwnSpeech {
	readonly #log: (line: string) => void;
	#state: OwnState = OWN_OFF;
	#child: ChildProcess | undefined;
	#configKey = "";
	#stopped = false;
	#attempts = 0;
	#startedAt = 0;
	#retryTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(log: (line: string) => void) {
		this.#log = log;
	}

	state(): OwnState {
		return this.#state;
	}

	/**
	 * Asks for the process to run with `binary` and `modelDir` (or to stop when `undefined`), starting or restarting it
	 * as needed. Never waits for the start: the state says what it is doing.
	 */
	ensure(binary: string, modelDir: string): OwnState {
		if (this.#stopped) return this.#state;
		const key = `${binary}|${modelDir}`;
		if (key !== this.#configKey) {
			this.#configKey = key;
			this.#attempts = 0;
			this.#state = { phase: "starting", url: "", problem: "" };
			void this.#restart(binary, modelDir);
			return this.#state;
		}
		if (this.#state.phase === "off" || this.#state.phase === "failed") {
			if (this.#retryTimer === undefined) this.#scheduleRetry(binary, modelDir);
		}
		return this.#state;
	}

	/** Stops the process and its retries. */
	async stop(): Promise<void> {
		this.#stopped = true;
		this.#configKey = "";
		if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
		this.#retryTimer = undefined;
		await this.#kill();
		this.#state = OWN_OFF;
	}

	async #restart(binary: string, modelDir: string): Promise<void> {
		if (this.#retryTimer !== undefined) clearTimeout(this.#retryTimer);
		this.#retryTimer = undefined;
		await this.#kill();
		if (this.#stopped || this.#configKey !== `${binary}|${modelDir}`) return;
		if (!isFile(binary)) {
			this.#fail(`binary not found: ${binary}`, binary, modelDir);
			return;
		}
		try {
			accessSync(modelDir, constants.R_OK);
		} catch {
			this.#fail(`model folder not found: ${modelDir}`, binary, modelDir);
			return;
		}
		let port: number;
		try {
			port = await freePort();
		} catch {
			this.#fail("no free port", binary, modelDir);
			return;
		}
		// A config change or a stop while the port resolved: do not spawn a second process.
		if (this.#stopped || this.#configKey !== `${binary}|${modelDir}`) return;
		const url = `127.0.0.1:${port}`;
		this.#state = { phase: "starting", url, problem: "" };
		this.#log(`starting ${binary} on ${url}`);
		const child = spawn(binary, ["-addr", url, "-model", modelDir], {
			stdio: ["pipe", "ignore", "pipe"],
			env: childEnv(),
		});
		this.#child = child;
		this.#startedAt = Date.now();
		let stderr = "";
		child.stderr?.on("data", (chunk: Buffer) => {
			const text = chunk.toString("utf8");
			stderr = (stderr + text).slice(-400);
			for (const line of text.split("\n")) if (line.trim() !== "") this.#log(line.trim().slice(0, 300));
		});
		child.on("exit", (code, signal) => {
			if (this.#child !== child) return;
			this.#child = undefined;
			if (this.#stopped) return;
			const steady = Date.now() - this.#startedAt > STEADY_MS;
			if (steady) this.#attempts = 0;
			this.#fail(`exited (${signal ?? code})`, binary, modelDir);
		});
		child.on("error", (error) => {
			if (this.#child !== child) return;
			this.#child = undefined;
			if (!this.#stopped) this.#fail(error.message, binary, modelDir);
		});
		await this.#awaitHealthy(child, url, binary, modelDir, () => stderr);
	}

	async #awaitHealthy(
		child: ChildProcess,
		url: string,
		binary: string,
		modelDir: string,
		stderrTail: () => string,
	): Promise<void> {
		const deadline = Date.now() + START_MS;
		while (Date.now() < deadline) {
			if (this.#child !== child || this.#stopped) return;
			const health = await ownHealth(url);
			if (health === "ready") {
				if (this.#child !== child || this.#stopped) return;
				this.#state = { phase: "ready", url, problem: "" };
				this.#attempts = 0;
				this.#log(`ready on ${url}`);
				return;
			}
			if (health === "loading" && this.#state.phase !== "loading") {
				this.#state = { phase: "loading", url, problem: "" };
				this.#log(`loading the model on ${url}`);
			}
			await new Promise((resolve) => setTimeout(resolve, POLL_MS));
		}
		if (this.#child !== child) return;
		this.#log(`not healthy after ${START_MS} ms: ${stderrTail().trim().slice(0, 200)}`);
		this.#fail("did not answer /healthz", binary, modelDir);
		child.kill();
	}

	#fail(problem: string, binary: string, modelDir: string): void {
		this.#state = { phase: "failed", url: "", problem };
		this.#log(`failed: ${problem}`);
		this.#scheduleRetry(binary, modelDir);
	}

	#scheduleRetry(binary: string, modelDir: string): void {
		if (this.#stopped || this.#retryTimer !== undefined) return;
		const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.#attempts);
		this.#attempts += 1;
		this.#retryTimer = setTimeout(() => {
			this.#retryTimer = undefined;
			if (this.#stopped || this.#configKey !== `${binary}|${modelDir}`) return;
			void this.#restart(binary, modelDir);
		}, delay);
	}

	async #kill(): Promise<void> {
		const child = this.#child;
		this.#child = undefined;
		if (child === undefined) return;
		try {
			child.kill("SIGTERM");
		} catch {
			// already gone
		}
		await new Promise<void>((resolve) => {
			const timer = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					// gone
				}
				resolve();
			}, 2_000);
			child.once("exit", () => {
				clearTimeout(timer);
				resolve();
			});
		});
	}
}
