// Builds packages/acp-core and installs the built package (a real directory, not a link: the plugin build refuses
// dependencies resolved through a link) into the repo's and the consuming plugins' node_modules for local development.
// Pi Roam installs the published package from npm for real installs.

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const core = join(root, "packages/acp-core");
const targets = [
	join(root, "node_modules/@estebanforge/pi-roam-acp-core"),
	join(root, "plugins/claude-provider/node_modules/@estebanforge/pi-roam-acp-core"),
	join(root, "plugins/antigravity-provider/node_modules/@estebanforge/pi-roam-acp-core"),
];

const manifest = JSON.parse(readFileSync(join(core, "package.json"), "utf8"));
for (const target of targets) {
	rmSync(target, { recursive: true, force: true });
	mkdirSync(target, { recursive: true });
	cpSync(join(core, "dist"), join(target, "dist"), { recursive: true });
	writeFileSync(join(target, "package.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
}
console.log(`acp-core synced into ${targets.length} node_modules`);
