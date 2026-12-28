#!/usr/bin/env node
// Pins the release branch's pi-speech binaries into lib/executables.ts (name, url, size, sha256): run after a release
// that changed speech/ and published bin/ to the repository's release branch.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const plugin = join(here, "..");
const bin = join(plugin, "bin");
const base = "https://raw.githubusercontent.com/EstebanForge/pi-roam-plugins/release/plugins/voice-input/bin/";
const entries = [];
for (const name of readdirSync(bin).sort()) {
	if (!name.startsWith("pi-speech-")) continue;
	const bytes = readFileSync(join(bin, name));
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	entries.push(
		`	${JSON.stringify(name)}: { url: \`\${BIN_URL}${name}\`, size: ${bytes.byteLength}, sha256: ${JSON.stringify(sha256)} },`,
	);
}
const file = join(plugin, "lib/executables.ts");
const text = readFileSync(file, "utf8");
const start = text.indexOf("export const EXECUTABLES: Readonly<Record<string, Executable>> = {");
const end = text.indexOf("};", start);
if (start < 0 || end < 0) throw new Error("executables.ts: EXECUTABLES block not found");
const next = `${text.slice(0, start)}export const EXECUTABLES: Readonly<Record<string, Executable>> = {\n${entries.join("\n")}\n${text.slice(end)}`;
writeFileSync(file, next);
console.log(`pinned ${entries.length} binaries`);
