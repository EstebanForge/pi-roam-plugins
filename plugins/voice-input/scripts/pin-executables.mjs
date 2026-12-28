#!/usr/bin/env node
// Pins the release branch's pi-speech files into lib/executables.ts: each binary with the shared libraries beside it
// (name, url, size, sha256). Run after a release that changed speech/ and published bin/ to the release branch.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const plugin = join(here, "..");
const bin = join(plugin, "bin");
const pinned = (name) => {
	const bytes = readFileSync(join(bin, name));
	return { name, size: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
};
const libs = (name) =>
	readdirSync(bin)
		.filter((file) => file !== name && /\.(so|dylib|dll)(\.\d+)*$/.test(file) && statSync(join(bin, file)).isFile())
		.sort()
		.map((file) => {
			const { name: _n, ...rest } = pinned(file);
			return `{ name: ${JSON.stringify(file)}, size: ${rest.size}, sha256: ${JSON.stringify(rest.sha256)} }`;
		});
const entries = [];
for (const name of readdirSync(bin).sort()) {
	if (!name.startsWith("pi-speech-")) continue;
	const { size, sha256 } = pinned(name);
	const files = libs(name);
	const libsText = files.length === 0 ? "" : `, files: [${files.join(", ")}]`;
	entries.push(
		`\t${JSON.stringify(name)}: { url: \`\${BIN_URL}${name}\`, size: ${size}, sha256: ${JSON.stringify(sha256)}${libsText} },`,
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
