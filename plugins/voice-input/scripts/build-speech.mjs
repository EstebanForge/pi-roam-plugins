#!/usr/bin/env node
// Builds speech/ into bin/pi-speech-<system>-<arch> for this machine, with the shared libraries it links beside it
// (sherpa-onnx, onnxruntime) and an $ORIGIN / @loader_path rpath so the binary finds them anywhere. Needs Go 1.27+ and
// a C toolchain (cgo). Run after changing speech/; scripts/pin-executables.mjs then pins the files' sizes and sha256.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const plugin = join(here, "..");
const system = { linux: "linux", android: "linux", darwin: "darwin", win32: "windows" }[process.platform];
const arch = process.arch === "x64" || process.arch === "arm64" ? process.arch : undefined;
if (system === undefined || arch === undefined) {
	console.error(`no pi-speech target for ${process.platform}-${process.arch}`);
	process.exit(1);
}
const name = `pi-speech-${system}-${arch}${process.platform === "win32" ? ".exe" : ""}`;
const bin = join(plugin, "bin");
mkdirSync(bin, { recursive: true });
const out = join(bin, name);
const rpath = system === "darwin" ? "-Wl,-rpath,@loader_path" : "-Wl,-rpath,$ORIGIN";
execFileSync("go", ["build", "-trimpath", "-o", out, "."], {
	cwd: join(plugin, "speech"),
	stdio: "inherit",
	env: { ...process.env, CGO_ENABLED: "1", CGO_LDFLAGS: `${process.env.CGO_LDFLAGS ?? ""} ${rpath}`.trim() },
});
console.log(`built ${out}`);

// The shared libraries the binary needs beside it: from the sherpa-onnx Go module's lib/ folder for this platform.
const goMod =
	process.platform === "win32"
		? "sherpa-onnx-go-windows"
		: system === "darwin"
			? "sherpa-onnx-go-macos"
			: "sherpa-onnx-go-linux";
const modCache = execFileSync("go", ["env", "GOMODCACHE"], { encoding: "utf8" }).trim();
const libRoot = join(modCache, "github.com", "k2-fsa", `${goMod}@v1.13.8`, "lib");
if (existsSync(libRoot)) {
	const wanted = arch === "x64" ? ["x86_64", "amd64"] : ["aarch64", "arm64"];
	const dir = readdirSync(libRoot).find((entry) => wanted.some((hint) => entry.includes(hint)));
	if (dir === undefined) {
		console.error(`no ${goMod} lib folder for ${arch} under ${libRoot}`);
		process.exit(1);
	}
	const libDir = join(libRoot, dir);
	for (const file of readdirSync(libDir)) {
		if (!/\.(so|dylib|dll)(\.\d+)*$/.test(file)) continue;
		const from = join(libDir, file);
		if (!statSync(from).isFile()) continue;
		copyFileSync(from, join(bin, file));
		console.log(`bundled ${file}`);
	}
} else {
	console.error(`no sherpa-onnx lib folder at ${libRoot}: the binary will need its libraries on the library path`);
}
