// The Archive link as a person meets it: the built-in fold is hidden, the link opens the board in Coding's main area,
// and the board draws its empty state. Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("the sidebar Archive link opens the board and hides the built-in fold", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
	const page = await openPage(
		{ plugins: [ROOT], as: owner, viewport: DESKTOP, colorScheme: "dark", ownServer: "archive board" },
		context,
	);
	const { browser, server } = page;
	try {
		await page.open(`/?app=${CodingApp}`);
		await browser.wait(
			`document.querySelector("[data-archive-rail-link]")?.getAttribute("href") != null && document.querySelector("[data-coding-archive]") !== null`,
		);
		const state = await browser.evaluate<{ link: string; fold: string }>(`(() => ({
			link: document.querySelector("[data-archive-rail-link]").textContent.trim(),
			fold: getComputedStyle(document.querySelector("[data-coding-archive]")).display,
		}))()`);
		assert.equal(state.link, "Archive");
		assert.equal(state.fold, "none");
		await browser.click("[data-archive-rail-link]");
		await browser.wait(
			`document.querySelector("[data-archive-page]") !== null && (document.querySelector("[data-archive-list]") !== null || document.querySelector("[data-archive-page]").textContent.includes("Nothing archived"))`,
		);
		const heading = await browser.evaluate<string>(`document.querySelector("[data-archive-page] h1").textContent`);
		assert.equal(heading, "Archive");
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await page.close(context);
	}
});
