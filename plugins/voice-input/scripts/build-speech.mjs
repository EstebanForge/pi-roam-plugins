#!/usr/bin/env node
// Builds speech/ into bin/pi-speech-<system>-<arch> for this machine. Needs Go 1.27+ and a C toolchain (cgo).
// Run after changing speech/; scripts/pin-executables.mjs then pins the built files' sizes and sha256 for source installs.

import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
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
mkdirSync(join(plugin, "bin"), { recursive: true });
const out = join(plugin, "bin", name);
execFileSync("go", ["build", "-trimpath", "-o", out, "."], {
	cwd: join(plugin, "speech"),
	stdio: "inherit",
	env: { ...process.env, CGO_ENABLED: "1" },
});
console.log(`built ${out}`);
