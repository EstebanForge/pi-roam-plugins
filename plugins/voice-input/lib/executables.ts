// The speech server binary (pi-speech, built from speech/) that ships with the packaged plugin in bin/. A plugin
// installed from the source (a git URL) has no bin/: its binary for the system is fetched from the repository's
// release branch and checked by length and sha256, pinned here by scripts/pin-executables.mjs after each release that
// changed speech/. The shared libraries it links (sherpa-onnx, onnxruntime) ride beside it in bin/ and are fetched the
// same way; the binary's rpath is $ORIGIN (its own folder). When none is pinned for the system, the plugin falls back
// to dictate-sidecar on PATH or ~/Apps/sherpa-onnx/dictate-sidecar (the author's earlier layout).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** One file of a release: its name in bin/, length and sha256. */
export type ExecutableFile = { readonly name: string; readonly size: number; readonly sha256: string };

export type Executable = {
	/** The main binary's URL in the release branch's bin/. */
	readonly url: string;
	readonly size: number;
	readonly sha256: string;
	/** The shared libraries it needs beside it (linux .so, macOS .dylib, windows .dll). */
	readonly files?: readonly ExecutableFile[];
};

/** pi-speech-<system>-<arch>[.exe] for this process's platform, or undefined where none is built. */
export function executableName(platform: string = process.platform, arch: string = process.arch): string | undefined {
	const system = ({ linux: "linux", android: "linux", darwin: "darwin", win32: "windows" } as Record<string, string>)[
		platform
	];
	if (system === undefined || (arch !== "x64" && arch !== "arm64")) return undefined;
	return `pi-speech-${system}-${arch}${platform === "win32" ? ".exe" : ""}`;
}

/** The release branch's bin/ folder of this repository. */
export const BIN_URL =
	"https://raw.githubusercontent.com/EstebanForge/pi-roam-plugins/release/plugins/voice-input/bin/";

/** The pinned binaries, by executable name. Filled by scripts/pin-executables.mjs. */
export const EXECUTABLES: Readonly<Record<string, Executable>> = {
	"pi-speech-linux-x64": {
		url: `${BIN_URL}pi-speech-linux-x64`,
		size: 9711928,
		sha256: "c4b38465de8dd5ff0599e26f05cf33cf83d4b3c7def0e8c4ec7606c7688ac9ac",
		files: [
			{
				name: "libonnxruntime.so",
				size: 27026609,
				sha256: "4b3607aebd1784b26b6f9b20e4bd974c7ab8287043e4d095cb7d2cb40b5e566e",
			},
			{
				name: "libsherpa-onnx-c-api.so",
				size: 5120672,
				sha256: "e50ae8bca4db52b7be04f56f8ac1502b940ca124a26fac0d48d8cef7fc9823d4",
			},
			{
				name: "libsherpa-onnx-cxx-api.so",
				size: 261840,
				sha256: "196b90972ddadf8133663b0cb86063c7b9d247687cd0689d0c800ec1ea08254b",
			},
		],
	},
};

/** The pinned binary for `name`, if any. */
export function downloadOf(name: string): Executable | undefined {
	return EXECUTABLES[name];
}

/** How long one file may take to arrive. */
const FETCH_MS = 120_000;

/** Downloads under way, by target path: concurrent callers share one fetch. */
const inflight = new Map<string, Promise<boolean>>();

function sizeMatches(path: string, size: number): boolean {
	if (!existsSync(path)) return false;
	try {
		return statSync(path).size === size;
	} catch {
		return false;
	}
}

/** Fetches `url` to `target`, checked by `size` and `sha256`; false on any failure (nothing is kept). */
async function fetchOne(
	url: string,
	target: string,
	size: number,
	sha256: string,
	executable: boolean,
	doFetch: typeof fetch,
): Promise<boolean> {
	try {
		mkdirSync(dirname(target), { recursive: true });
		const response = await doFetch(url, { signal: AbortSignal.timeout(FETCH_MS) });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength !== size) throw new Error(`got ${bytes.byteLength} bytes, expected ${size}`);
		const digest = createHash("sha256").update(bytes).digest("hex");
		if (digest !== sha256) throw new Error("sha256 mismatch");
		const part = `${target}.part`;
		await writeFile(part, bytes);
		if (executable && process.platform !== "win32") await chmod(part, 0o755);
		await rename(part, target);
		return true;
	} catch {
		await rm(`${target}.part`, { force: true }).catch(() => {});
		return false;
	}
}

/**
 * Makes the executable at `target` match `source`: the binary and its shared libraries (in the same folder), each
 * fetched only when absent or of another size, checked by size and sha256. Concurrent calls for one target share one
 * fetch. Returns false when any file could not be fetched (the target is not used then).
 */
export function fetchExecutable(source: Executable, target: string, doFetch: typeof fetch = fetch): Promise<boolean> {
	const running = inflight.get(target);
	if (running !== undefined) return running;
	const work = (async () => {
		if (!sizeMatches(target, source.size)) {
			if (!(await fetchOne(source.url, target, source.size, source.sha256, true, doFetch))) return false;
		}
		const dir = dirname(target);
		for (const file of source.files ?? []) {
			const beside = join(dir, file.name);
			if (sizeMatches(beside, file.size)) continue;
			if (!(await fetchOne(`${BIN_URL}${file.name}`, beside, file.size, file.sha256, false, doFetch))) return false;
		}
		return true;
	})().finally(() => {
		inflight.delete(target);
	});
	inflight.set(target, work);
	return work;
}
