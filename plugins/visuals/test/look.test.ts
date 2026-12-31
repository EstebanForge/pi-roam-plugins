// That a drawing looks as if Pi had drawn it: its controls beside Pi's own, on a desktop and a phone.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN. VISUALS_SHOTS=<folder> keeps pictures of every part, light and
// dark; VISUALS_BESIDE=<name> has the look of the sibling plugins named with it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { charts, containers, controls } from "./parts.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BESIDE = (process.env.VISUALS_BESIDE?.split(",") ?? []).map((name) => `${ROOT}../${name}`);
const SHOTS = process.env.VISUALS_SHOTS;
const BOX = "[data-coding-session] [data-message]";
const drawing = (at: number) => `document.querySelectorAll("[data-visuals-drawing='done']")[${at}]`;

/** What is measured of the drawn controls, in the page. */
const MEASURED = `(() => {
	const one = ${drawing(0)};
	const box = (element) => element.getBoundingClientRect();
	const button = one.querySelector("[role='form'] [data-visuals-button]");
	const { x, y, height } = box(button);
	const hit = document.elementFromPoint(x + 20, y - 3);
	return {
		pis: [...button.classList].some((name) => name.startsWith("button-module_root")),
		button: height,
		field: box(one.querySelector(".openui-input")).height,
		menu: box(one.querySelector(".openui-select-trigger")).height,
		date: box(one.querySelector(".openui-date-picker-trigger")).height,
		overButton: button.contains(hit),
		spills: [...document.querySelectorAll("[data-visuals-button]")].some((each) => {
			const words = document.createRange();
			words.selectNodeContents(each);
			const [inner, outer] = [box(words), box(each)];
			return inner.left < outer.left || inner.right > outer.right || inner.top < outer.top || inner.bottom > outer.bottom;
		}),
		wide: document.documentElement.scrollWidth > innerWidth,
	};
})()`;

type Measured = {
	readonly pis: boolean;
	readonly button: number;
	readonly field: number;
	readonly menu: number;
	readonly date: number;
	readonly overButton: boolean;
	readonly spills: boolean;
	readonly wide: boolean;
};

/** Draws every part in a session at `size`, keeps pictures where asked, and says what the controls measure. */
async function look(name: string, size: typeof DESKTOP): Promise<Measured> {
	const page = await openPage(
		{ plugins: [ROOT, ...BESIDE, TEST_MODEL_PROVIDER], as: owner, viewport: size, colorScheme: "light" },
		context,
	);
	const { browser, server } = page;
	try {
		await page.open(`/?app=${CodingApp}`);
		await browser.wait(`document.querySelector("[data-coding-rail]") !== null`);
		assert.deepEqual(server.errors, [], "the plugin is built");
		const root = await browser.evaluate<WorkspaceId>(
			`document.querySelector("[data-coding-rail]").dataset.codingRail`,
		);
		// Charts are only to be looked at.
		const kinds = SHOTS === undefined ? [controls, containers] : [controls, containers, charts];
		const script = kinds.map((code) => `\`\`\`openui-lang\n${code}\n\`\`\``);
		const provider = await testModelProvider(server, { workspace: root, by: page.as, script }, context);
		const session = await server.host.root(async (ctx) => {
			const by = { kind: "person", person: page.as.person } as const;
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const input = { workspace: root, name: "Every part", input: { model }, by };
			return (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, input, ctx)).workspace;
		}, context);
		await page.open(`/w/${root}/${session}`);
		await browser.wait(`document.querySelector(${JSON.stringify(BOX)}) !== null`);
		for (const at of kinds.keys()) {
			await browser.type(BOX, "Go on");
			await browser.click("[data-coding-session] [data-composer-send]");
			await browser.wait(`${drawing(at)} !== undefined`);
		}
		// As high as all of it, so nothing scrolls away.
		await browser.size({ ...size, height: size === DESKTOP ? 7_000 : 9_000 });
		await browser.wait(`${drawing(kinds.length - 1)} !== undefined && ${drawing(0)}.getBoundingClientRect().top > 0`);
		// Laid out anew: the button is where it says it is.
		await browser.wait(
			`(() => { const button = ${drawing(0)}.querySelector("[role='form'] [data-visuals-button]"); const { x, y } = button.getBoundingClientRect(); return button.contains(document.elementFromPoint(x + 20, y + 10)); })()`,
		);
		const measured = await browser.evaluate<Measured>(MEASURED);
		// A field left empty that must not be says so by its edge as well.
		const edge = `getComputedStyle(${drawing(0)}.querySelector(".openui-input")).borderTopColor`;
		const plain = await browser.evaluate<string>(edge);
		await browser.evaluate(
			`[...${drawing(0)}.querySelectorAll("[role='form'] [data-visuals-button]")].at(-1).click()`,
		);
		await browser.wait(
			`${drawing(0)}.querySelector(".openui-input[aria-invalid='true']") !== null && ${edge} !== ${JSON.stringify(plain)}`,
		);
		if (SHOTS !== undefined)
			for (const scheme of ["light", "dark"]) {
				await browser.evaluate(`document.documentElement.dataset.colorScheme = "${scheme}"`);
				await new Promise((resolve) => setTimeout(resolve, 600));
				await browser.screenshot(join(SHOTS, `parts-${name}-${scheme}.png`));
			}
		assert.deepEqual(browser.errors, []);
		return measured;
	} finally {
		await page.close(context);
	}
}

describe("a drawing's controls are Pi's", { concurrency: 2 }, () => {
	it("on a desktop: one height", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
		const { pis, button, field, menu, date, spills, wide } = await look("desktop", DESKTOP);
		assert.ok(pis, "the button is Pi's own");
		assert.equal(button, 32);
		// A field is as high as its line and its room, which a theme's type changes by a pixel or two.
		for (const each of [field, menu, date]) assert.ok(Math.abs(each - button) <= 2, `${each} beside ${button}`);
		assert.equal(spills, false, "a long label stays in its button");
		assert.equal(wide, false);
	});

	it("on a phone: 36 high, 44 to a finger", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
		const { button, field, menu, date, overButton, spills, wide } = await look("phone", PHONE);
		assert.deepEqual([button, field, menu, date], [36, 36, 36, 36]);
		assert.ok(overButton, "a finger just over the button is on it");
		assert.equal(spills, false, "a long label stays in its button");
		assert.equal(wide, false, "nothing is wider than the screen");
	});
});
