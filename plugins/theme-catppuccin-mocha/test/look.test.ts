// The theme as a person meets it: Eforge's shapes and icons are on the page with Pi's default
// typography, dark mode takes Mocha's colors and light mode keeps Pi's own. Skipped without
// PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Look = {
	readonly icons: boolean;
	readonly bgApp: string;
	readonly bgElement: string;
	readonly accent9: string;
	readonly radiusSmall: string;
	readonly ui: string;
	readonly prose: string;
	readonly mono: string;
	readonly faces: string[];
	readonly mask: boolean;
};

const READ = `(() => {
	const root = getComputedStyle(document.documentElement);
	return {
		icons: document.documentElement.hasAttribute("data-tk-eforge-icons"),
		bgApp: root.getPropertyValue("--eforge-bg-app").trim(),
		bgElement: root.getPropertyValue("--eforge-bg-element").trim(),
		accent9: root.getPropertyValue("--eforge-accent9").trim(),
		radiusSmall: root.getPropertyValue("--semantic-dimension-radius-small").trim(),
		ui: root.getPropertyValue("--semantic-font-family-ui").trim(),
		prose: root.getPropertyValue("--semantic-font-family-prose").trim(),
		mono: root.getPropertyValue("--primitive-font-family-mono").trim(),
		faces: [...document.fonts].map((face) => face.family.replaceAll('"', "") + " " + face.status),
		mask: root.getPropertyValue("--tk-eforge-Search").trim().startsWith('url("data:image/svg+xml'),
	};
})()`;

const READY = `document.documentElement.hasAttribute("data-tk-eforge-icons")`;

async function look(colorScheme: "light" | "dark"): Promise<Look> {
	const page = await openPage(
		{
			plugins: [ROOT],
			as: owner,
			viewport: DESKTOP,
			colorScheme,
			ownServer: `catppuccin eforge look in ${colorScheme}`,
		},
		context,
	);
	const { browser, server } = page;
	try {
		await page.open("/");
		await browser.wait(READY);
		const seen = await browser.evaluate<Look>(READ);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
		return seen;
	} finally {
		await page.close(context);
	}
}

it("takes Mocha's colors and Eforge's shapes in dark mode", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
	const seen = await look("dark");
	assert.equal(seen.icons, true, "icon masks are installed");
	assert.equal(seen.bgApp, "#1e1e2e", "canvas is Mocha Base");
	assert.equal(seen.bgElement, "#181825", "raised elements are Mocha Mantle");
	assert.equal(seen.accent9, "#89b4fa", "the primary accent is Mocha Blue");
	assert.equal(seen.radiusSmall, "4px", "Eforge's control radius is applied");
	assert.match(seen.ui, /Niphra/, "ui keeps Pi's default font");
	assert.match(seen.prose, /Niphra/, "prose keeps Pi's default font");
	assert.match(seen.mono, /Niphra Mono/, "mono keeps Pi's default font");
	assert.ok(!seen.faces.some((face) => face.startsWith("Commit Mono")), "Commit Mono is not loaded");
	assert.equal(seen.mask, true, "a mask custom property carries its SVG");
});

it("keeps Pi's colors with Eforge's shapes in light mode", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
	const seen = await look("light");
	assert.equal(seen.icons, true, "icon masks are installed");
	assert.match(seen.bgApp, /^oklch|^#|^rgb/, "the canvas follows Pi's light token");
	assert.doesNotMatch(seen.bgApp, /#1e1e2e/, "Mocha Base stays out of light mode");
	assert.doesNotMatch(seen.accent9, /#89b4fa/, "Mocha Blue stays out of light mode");
	assert.equal(seen.radiusSmall, "4px", "Eforge's control radius is applied");
	assert.match(seen.mono, /Niphra Mono/, "mono keeps Pi's default font");
});
