// Builds every shared package under packages/ and installs each built package (a real directory, not a link: the
// plugin build refuses dependencies resolved through a link) into the repo's node_modules and into the node_modules
// of every plugin that declares it as a dependency. Pi Roam installs the published packages from npm for real installs.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const packagesDir = join(root, "packages");
const pluginsDir = join(root, "plugins");

const packages = readdirSync(packagesDir, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, "package.json")))
	.map((entry) => {
		const dir = join(packagesDir, entry.name);
		const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
		execFileSync(process.execPath, [join(root, "scripts/build-package.mjs")], { cwd: dir, stdio: "inherit" });
		return { dir, manifest };
	});

const plugins = readdirSync(pluginsDir, { withFileTypes: true })
	.filter((entry) => entry.isDirectory() && existsSync(join(pluginsDir, entry.name, "package.json")))
	.map((entry) => {
		const dir = join(pluginsDir, entry.name);
		const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
		return { dir, dependencies: { ...manifest.dependencies } };
	});

for (const { dir, manifest } of packages) {
	const targets = [
		join(root, "node_modules", ...manifest.name.split("/")),
		...plugins
			.filter((plugin) => manifest.name in plugin.dependencies)
			.map((plugin) => join(plugin.dir, "node_modules", ...manifest.name.split("/"))),
	];
	for (const target of targets) {
		rmSync(target, { recursive: true, force: true });
		mkdirSync(target, { recursive: true });
		cpSync(join(dir, "dist"), join(target, "dist"), { recursive: true });
		writeFileSync(join(target, "package.json"), `${JSON.stringify(manifest, null, "\t")}\n`);
	}
	console.log(`${manifest.name} synced into ${targets.length} node_modules`);
}
