// The Archive row as a person meets it: one Archive in the rail (the built-in fold and the board thing's top content
// row are hidden), its ⋯ menu is the board thing's own (Rename, Open settings), and the row opens the board in
// Coding's main area, which draws its empty state. Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ROW = "[data-archive-rail-row]";

it("the sidebar Archive row opens the board, hides the built-in fold and has its menu", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
	const page = await openPage(
		{ plugins: [ROOT], as: owner, viewport: DESKTOP, colorScheme: "dark", ownServer: "archive board" },
		context,
	);
	const { browser, server } = page;
	try {
		await page.open(`/?app=${CodingApp}`);
		await browser.wait(
			`document.querySelector("${ROW}") !== null && document.querySelector("[data-coding-archive]") !== null`,
		);
		const state = await browser.evaluate<{ rows: number; visible: number; fold: string; link: string }>(`(() => {
			const rows = [...document.querySelectorAll("[data-coding-rail] [data-coding-thing]")];
			const shown = (row) => {
				for (let el = row; el !== null; el = el.parentElement) if (getComputedStyle(el).display === "none") return false;
				return true;
			};
			return {
				rows: rows.length,
				visible: rows.filter(shown).length,
				fold: getComputedStyle(document.querySelector("[data-coding-archive]")).display,
				link: document.querySelector("${ROW} [data-coding-row-name]").textContent.trim(),
			};
		})()`);
		// The board thing's top content row and this one: only this one shows.
		assert.equal(state.rows, 2);
		assert.equal(state.visible, 1);
		assert.equal(state.fold, "none");
		assert.equal(state.link, "Archive");

		// The row's ⋯ menu is the thing row's: Rename and Open settings, no Remove (the seeded board is fixed).
		await browser.evaluate(
			`document.querySelector("${ROW} a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 80, clientY: 200 }))`,
		);
		await browser.settled('[data-coding-action="pi.coding.rename"]');
		const actions = await browser.evaluate<string[]>(
			`[...document.querySelectorAll("[data-coding-action]")].map((one) => one.getAttribute("data-coding-action"))`,
		);
		assert.deepEqual(actions, ["pi.coding.rename", "pi.coding.settings"]);
		await browser.escape();

		await browser.click(`${ROW} a`);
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
