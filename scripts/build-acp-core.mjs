// Builds packages/acp-core (TypeScript source) to dist/*.js: one shared ESM bundle graph (splitting on) so the entry
// points share one instance of the bridge and client modules. Plugins bundle the built files at plugin build time.

import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const dir = fileURLToPath(new URL("../packages/acp-core/", import.meta.url));
rmSync(`${dir}dist`, { recursive: true, force: true });
await build({
	absWorkingDir: dir,
	entryPoints: ["index.ts", "client.ts", "adapter.ts", "process-tree.ts", "redact.ts"],
	outdir: "dist",
	bundle: true,
	splitting: true,
	format: "esm",
	platform: "node",
	target: "node22",
	// The host package is answered by the plugin's runtime (and the plugin build's own rules), never bundled here.
	external: ["@earendil-works/pi-roam", "@earendil-works/pi-roam/*"],
	logLevel: "warning",
});
