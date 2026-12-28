// Builds a shared package under packages/<name> (TypeScript source) to dist/*.js: one shared ESM bundle graph
// (splitting on) so the package's entry points share one instance of its modules. The host packages are external:
// the plugin build answers them. Plugins bundle the built files at plugin build time.

import { execFileSync } from "node:child_process";
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const dir = fileURLToPath(new URL(".", `file://${process.cwd()}/`));
const manifest = JSON.parse(readFileSync(`${dir}package.json`, "utf8"));
const entries = manifest.buildEntries;
if (!Array.isArray(entries) || entries.length === 0) throw new Error(`${manifest.name}: package.json buildEntries is empty`);
rmSync(`${dir}dist`, { recursive: true, force: true });
await build({
	absWorkingDir: dir,
	entryPoints: entries,
	outdir: "dist",
	bundle: true,
	splitting: true,
	format: "esm",
	platform: "node",
	target: "node22",
	jsx: "automatic",
	logLevel: "warning",
	// The host packages are answered by the plugin's runtime (and the plugin build's own rules), never bundled here.
	external: [
		"@earendil-works/pi-roam",
		"@earendil-works/pi-roam/*",
		"@earendil-works/elanor-react",
		"@earendil-works/elanor-react/*",
		"*.module.css",
		"react",
		"react/jsx-runtime",
	],
});
// Copy CSS modules beside the built JS so consuming plugins' Chord build scopes them.
for (const entry of readdirSync(dir, { withFileTypes: true })) {
	if (entry.isFile() && entry.name.endsWith(".module.css")) {
		cpSync(join(dir, entry.name), join(dir, "dist", entry.name));
	}
}
// Type declarations beside the built JS (the package's entry points and their types).
const root = fileURLToPath(new URL("..", import.meta.url));
execFileSync(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", join(dir, "tsconfig.build.json")], {
	cwd: dir,
	stdio: "inherit",
});
