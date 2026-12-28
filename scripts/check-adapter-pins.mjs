// Checks that every pinned ACP adapter (claude-provider, codex-provider) is on the latest npm release, so a pinned
// adapter does not fall behind the CLI's model list (the Claude ACP 0.76.0 vs 0.120.1 case). Network: run before a
// release, not in verify.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const pins = [
	{ plugin: "claude-provider", file: "acp/adapter.ts" },
	{ plugin: "codex-provider", file: "acp/adapter.ts" },
];

let behind = 0;
for (const pin of pins) {
	const source = readFileSync(join(root, "plugins", pin.plugin, pin.file), "utf8");
	const pkg = /ADAPTER_PACKAGE = "([^"]+)"/.exec(source)?.[1];
	const version = /ADAPTER_VERSION = "([^"]+)"/.exec(source)?.[1];
	if (pkg === undefined || version === undefined) {
		console.log(`SKIP ${pin.plugin}: no ADAPTER_PACKAGE/ADAPTER_VERSION found`);
		continue;
	}
	let latest;
	try {
		const response = await fetch(`https://registry.npmjs.org/${pkg.replace("/", "%2f")}/latest`);
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		latest = (await response.json()).version;
	} catch (error) {
		console.log(`UNKNOWN ${pin.plugin}: ${pkg} pinned ${version} (could not read latest: ${error.message})`);
		continue;
	}
	const ok = latest === version;
	if (!ok) behind++;
	console.log(`${ok ? "OK" : "BEHIND"} ${pin.plugin}: ${pkg} pinned ${version}, latest ${latest}`);
}
if (behind > 0) {
	console.error(`${behind} adapter pin(s) behind latest: bump ADAPTER_VERSION (and the README) and release the provider.`);
	process.exit(1);
}
