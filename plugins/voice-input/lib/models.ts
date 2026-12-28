// The Parakeet v3 model the speech server needs (int8, 641 MB), downloaded on demand from the sherpa-onnx model
// repository into the Pi's cache folder, each file checked by size and sha256. The settings page offers the download
// when the model is missing; a model folder set in the settings is used as it is (no download).

import { createHash } from "node:crypto";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Where the model files come from (the sherpa-onnx Parakeet TDT 0.6B v3 int8 export). */
export const MODEL_BASE_URL =
	"https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/main/";

export type ModelFile = { readonly name: string; readonly size: number; readonly sha256: string };

/** The files of the model, with their exact sizes and hashes. */
export const MODEL_FILES: readonly ModelFile[] = [
	{
		name: "encoder.int8.onnx",
		size: 652_282_294,
		sha256: "1afbe69c1ffdabee94755f42e4daf1d93549131a3da11356bda84fcef0f2c479",
	},
	{
		name: "decoder.int8.onnx",
		size: 11_845_274,
		sha256: "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
	},
	{
		name: "joiner.int8.onnx",
		size: 6_355_277,
		sha256: "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
	},
	{ name: "tokens.txt", size: 93_939, sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d" },
];

/** The model's total size in bytes (about 641 MB). */
export const MODEL_BYTES = MODEL_FILES.reduce((sum, file) => sum + file.size, 0);

/** Where the downloaded model lives under the Pi's cache folder. */
export const MODEL_FOLDER = "parakeet-tdt-0.6b-v3-int8";

/** The default model folder in `cacheDir`. */
export function cacheModelDir(cacheDir: string): string {
	return join(cacheDir, "estebanforge.voiceinput", "models", MODEL_FOLDER);
}

/** Whether every file of `files` is in `dir` with its exact size. */
export function modelReady(dir: string, files: readonly ModelFile[] = MODEL_FILES): boolean {
	for (const file of files) {
		try {
			if (statSync(join(dir, file.name)).size !== file.size) return false;
		} catch {
			return false;
		}
	}
	return true;
}

/** The legacy model folder (the author's earlier ~/.local/share layout): used when the cache copy is absent and it is there. */
export function legacyModelDir(home: string): string {
	return join(home, ".local", "share", "sherpa-onnx", "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8");
}

export type ModelStatus = "missing" | "downloading" | "ready" | "failed";

export type ModelState = {
	readonly status: ModelStatus;
	/** Bytes downloaded so far (the finished files' sizes plus the one in flight). */
	readonly done: number;
	readonly total: number;
	/** Why the last download failed ("" when it did not). */
	readonly problem: string;
};

export function sha256Of(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Downloads `files` from `base` into `dir`: each to `<name>.part`, checked by exact size and sha256, then renamed;
 * `onBytes` gets the running byte count. Rejects (and leaves no part file) on a bad size, hash or network error.
 */
export async function downloadFiles(
	dir: string,
	files: readonly ModelFile[],
	base: string,
	onBytes: (done: number) => void,
	options: { readonly fetch?: typeof fetch; readonly signal?: AbortSignal } = {},
): Promise<void> {
	const doFetch = options.fetch ?? fetch;
	await mkdir(dir, { recursive: true });
	let finished = 0;
	for (const file of files) {
		const url = `${base}${file.name}`;
		const part = join(dir, `${file.name}.part`);
		const target = join(dir, file.name);
		if (existsSync(target)) {
			try {
				if ((await stat(target)).size === file.size) {
					finished += file.size;
					onBytes(finished);
					continue;
				}
			} catch {
				// re-download
			}
		}
		let response: Response;
		try {
			response = await doFetch(url, { signal: options.signal });
		} catch (error) {
			throw new Error(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (!response.ok || response.body === null) {
			throw new Error(`${file.name}: HTTP ${response.status}`);
		}
		const hash = createHash("sha256");
		let written = 0;
		let reported = Date.now();
		// Hashing and progress happen inside the pipeline (a data listener would switch the stream to flowing mode
		// before pipe attaches); progress is reported at most every 200 ms and once at the end.
		const tap = new Transform({
			transform(chunk: Buffer, _encoding, done) {
				hash.update(chunk);
				written += chunk.length;
				const now = Date.now();
				if (now - reported >= 200) {
					reported = now;
					onBytes(finished + written);
				}
				done(null, chunk);
			},
		});
		try {
			await pipeline(Readable.fromWeb(response.body as never), tap, createWriteStream(part));
			onBytes(finished + written);
		} catch (error) {
			await rm(part, { force: true });
			throw new Error(`${file.name}: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (written !== file.size) {
			await rm(part, { force: true });
			throw new Error(`${file.name}: got ${written} bytes, expected ${file.size}`);
		}
		const digest = hash.digest("hex");
		if (digest !== file.sha256) {
			await rm(part, { force: true });
			throw new Error(`${file.name}: sha256 ${digest.slice(0, 12)}… does not match`);
		}
		await rename(part, target);
		finished += file.size;
		onBytes(finished);
	}
}

/** One download at a time of the model into `dir`, with the state the settings page shows. */
export class ModelDownload {
	readonly #dir: string;
	readonly #log: (line: string) => void;
	readonly #files: readonly ModelFile[];
	readonly #base: string;
	readonly #doFetch: typeof fetch | undefined;
	readonly #onChange: (() => void) | undefined;
	#state: ModelState;
	#running: Promise<void> | undefined;

	constructor(options: {
		readonly dir: string;
		readonly log: (line: string) => void;
		readonly files?: readonly ModelFile[];
		readonly base?: string;
		readonly fetch?: typeof fetch;
		readonly onChange?: () => void;
	}) {
		this.#dir = options.dir;
		this.#log = options.log;
		this.#files = options.files ?? MODEL_FILES;
		this.#base = options.base ?? MODEL_BASE_URL;
		this.#doFetch = options.fetch;
		this.#onChange = options.onChange;
		this.#state = this.#read();
	}

	#read(): ModelState {
		const total = this.#files.reduce((sum, file) => sum + file.size, 0);
		if (modelReady(this.#dir, this.#files)) return { status: "ready", done: total, total, problem: "" };
		return { status: "missing", done: 0, total, problem: "" };
	}

	state(): ModelState {
		if (this.#running === undefined) {
			const read = this.#read();
			// Files that are all there now win over an earlier failure; a failure otherwise stays until the next start.
			if (read.status === "ready") this.#state = read;
			else if (this.#state.status === "failed")
				this.#state = { ...read, status: "failed", problem: this.#state.problem };
			else this.#state = read;
		}
		return this.#state;
	}

	/** Starts (or joins) the download; progress updates `state()` as bytes arrive. */
	start(): void {
		if (this.#running !== undefined) return;
		const total = this.#files.reduce((sum, file) => sum + file.size, 0);
		this.#state = { status: "downloading", done: 0, total, problem: "" };
		this.#log(`downloading the model (${(total / 1e6).toFixed(0)} MB) into ${this.#dir}`);
		const run = downloadFiles(
			this.#dir,
			this.#files,
			this.#base,
			(done) => {
				this.#state = { ...this.#state, done };
				this.#onChange?.();
			},
			this.#doFetch === undefined ? {} : { fetch: this.#doFetch },
		)
			.then(
				() => {
					this.#state = { status: "ready", done: total, total, problem: "" };
					this.#log("model downloaded");
				},
				(error: unknown) => {
					this.#state = {
						status: "failed",
						done: 0,
						total,
						problem: error instanceof Error ? error.message : String(error),
					};
					this.#log(`model download failed: ${this.#state.problem}`);
				},
			)
			.finally(() => {
				this.#running = undefined;
				this.#onChange?.();
			});
		this.#running = run;
		this.#onChange?.();
	}

	/** Whether a download is under way. */
	get running(): boolean {
		return this.#running !== undefined;
	}

	/** Waits for a download under way (tests). */
	async settled(): Promise<void> {
		await this.#running;
	}

	/** Deletes the downloaded model files (not while downloading). */
	async remove(): Promise<void> {
		if (this.#running !== undefined) return;
		await rm(this.#dir, { recursive: true, force: true });
		this.#state = { ...this.#read(), problem: "" };
		this.#log("model removed");
		this.#onChange?.();
	}
}
