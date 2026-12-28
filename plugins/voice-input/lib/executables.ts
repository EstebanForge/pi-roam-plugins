// The speech server binary (`pi-speech`, built from `speech/`) that ships with the packaged plugin in `bin/`. A plugin
// installed from the source (a git URL) has no `bin/`: its binary for the system is fetched from the repository's
// `release` branch and checked by length and sha256, pinned here by scripts/pin-executables.mjs after each release that
// changed `speech/`. When none is pinned for the system, the plugin falls back to `dictate-sidecar` on PATH or
// ~/Apps/sherpa-onnx/dictate-sidecar (the author's earlier layout).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { chmod, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type Executable = { readonly url: string; readonly size: number; readonly sha256: string };

/** `pi-speech-<system>-<arch>[.exe]` for this process's platform, or undefined where none is built. */
export function executableName(platform: string = process.platform, arch: string = process.arch): string | undefined {
	const system = ({ linux: "linux", android: "linux", darwin: "darwin", win32: "windows" } as Record<string, string>)[
		platform
	];
	if (system === undefined || (arch !== "x64" && arch !== "arm64")) return undefined;
	return `pi-speech-${system}-${arch}${platform === "win32" ? ".exe" : ""}`;
}

/** The release branch's `bin/` folder of this repository. */
export const BIN_URL =
	"https://raw.githubusercontent.com/EstebanForge/pi-roam-plugins/release/plugins/voice-input/bin/";

/** The pinned binaries, by executable name. Filled by scripts/pin-executables.mjs. */
export const EXECUTABLES: Readonly<Record<string, Executable>> = {
	"pi-speech-linux-x64": {
		url: `${BIN_URL}pi-speech-linux-x64`,
		size: 9711536,
		sha256: "18d3c00dc34d71a5acd4870d7699521becd8471fa73135f5709550470ac69988",
	},
};

/** The pinned binary for `name`, if any. */
export function downloadOf(name: string): Executable | undefined {
	return EXECUTABLES[name];
}

/**
 * The executable at `target`, fetched from `source` when absent or of another size: written beside it and renamed,
 * checked by size and sha256. Returns false when the download failed (the target is not used).
 */
export async function fetchExecutable(
	source: Executable,
	target: string,
	doFetch: typeof fetch = fetch,
): Promise<boolean> {
	if (existsSync(target)) {
		try {
			if (statSync(target).size === source.size) return true;
		} catch {
			// fetch again
		}
	}
	try {
		mkdirSync(dirname(target), { recursive: true });
		const response = await doFetch(source.url);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength !== source.size) throw new Error(`got ${bytes.byteLength} bytes, expected ${source.size}`);
		const digest = createHash("sha256").update(bytes).digest("hex");
		if (digest !== source.sha256) throw new Error("sha256 mismatch");
		const part = `${target}.part`;
		await writeFile(part, bytes);
		await chmod(part, 0o755).catch(() => {});
		await rename(part, target);
		return true;
	} catch {
		await rm(`${target}.part`, { force: true }).catch(() => {});
		return false;
	}
}
