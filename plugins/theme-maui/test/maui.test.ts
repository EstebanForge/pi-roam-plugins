// The theme as a person meets it: Maui tokens, the Commit Mono face and the icon masks are on the
// page, and Appearance's dark scheme switches the palette. Skipped without PI_ROAM_BROWSER_TESTS=1
// and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

type Look = {
	readonly icons: boolean;
	readonly bg: string;
	readonly mono: string;
	readonly faces: string[];
	readonly mask: boolean;
};

const READ = `(() => {
	const root = getComputedStyle(document.documentElement);
	return {
		icons: document.documentElement.hasAttribute("data-tk-maui-icons"),
		bg: root.getPropertyValue("--maui-bg-app").trim(),
		mono: root.getPropertyValue("--primitive-font-family-mono").trim(),
		faces: [...document.fonts].map((face) => face.family + " " + face.status),
		mask: root.getPropertyValue("--tk-maui-Search").trim().startsWith('url("data:image/svg+xml'),
	};
})()`;

const READY = `document.documentElement.hasAttribute("data-tk-maui-icons") &&
	[...document.fonts].some((face) => face.family.replaceAll('"', "") === "Commit Mono" && face.status === "loaded")`;

for (const [scheme, bg] of [
	["light", "#fcfcfc"],
	["dark", "#111"],
] as const) {
	it(`styles the page in ${scheme}`, { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
		const page = await openPage(
			{
				plugins: [ROOT],
				as: owner,
				viewport: DESKTOP,
				colorScheme: scheme,
				ownServer: `maui theme in ${scheme}`,
			},
			context,
		);
		const { browser, server } = page;
		try {
			await page.open("/");
			await browser.wait(READY);
			const look = await browser.evaluate<Look>(READ);
			assert.equal(look.icons, true, "icon masks are installed");
			assert.equal(look.bg, bg, "the Maui palette follows the colour scheme");
			assert.match(look.mono, /Commit Mono/, "the mono token points at Commit Mono");
			assert.ok(
				look.faces.some((face) => face.replaceAll('"', "") === "Commit Mono loaded"),
				"the face is loaded",
			);
			assert.equal(look.mask, true, "a mask custom property carries its SVG");
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} finally {
			await page.close(context);
		}
	});
}
