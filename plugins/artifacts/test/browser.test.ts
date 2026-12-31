// The drawings as a person meets them: a session in Coding, an answer drawn in the reply, a press and a form sent back.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; VISUALS_SHOTS=<folder> keeps screenshots.
import assert from "node:assert/strict";
import { join } from "node:path";
import { it } from "node:test";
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
import { ANSWERS } from "./answers.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOX = "[data-coding-session] [data-message]";
const SEND = "[data-coding-session] [data-composer-send]";
const answer = (at: number) => ANSWERS[at] as string;
const drawings = `[...document.querySelectorAll("[data-visuals-drawing]")]`;
const button = (text: string) =>
	`[...document.querySelectorAll("[data-visuals-drawing] button")].findLast((one) => one.textContent.trim() === ${JSON.stringify(text)})`;
const mine = `[...document.querySelectorAll("[data-transcript-user='own']")].map((one) => one.innerText).join("\\n")`;

it("draws in the reply and sends what is pressed", { skip: BROWSER_SKIP }, async () => {
	const page = await openPage(
		{ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP, colorScheme: "light" },
		context,
	);
	const { browser, server } = page;
	const shot = async (name: string) => {
		if (process.env.VISUALS_SHOTS === undefined) return;
		await new Promise((resolve) => setTimeout(resolve, 1_200));
		await browser.screenshot(join(process.env.VISUALS_SHOTS, `${name}.png`));
	};
	try {
		await page.open(`/?app=${CodingApp}`);
		await browser.wait(`document.querySelector("[data-coding-rail]") !== null`);
		assert.deepEqual(server.errors, [], "the plugin is built");
		const root = await browser.evaluate<WorkspaceId>(
			`document.querySelector("[data-coding-rail]").dataset.codingRail`,
		);
		const script = [
			answer(0),
			answer(1),
			answer(2),
			answer(3),
			answer(5),
			"Plain code stays code:\n\n```ts\nconst root = 1;\n```\n\nAnd one that can't be drawn:\n\n```openui-lang\nroot = Col(\n```",
		];
		const provider = await testModelProvider(server, { workspace: root, by: page.as, script }, context);
		await server.host.root(async (ctx) => {
			const by = { kind: "person", person: page.as.person } as const;
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const input = { workspace: root, name: "Pick a database", input: { model }, by };
			await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, input, ctx);
		}, context);
		const row = `[...document.querySelectorAll("[data-coding-sidebar] a")].find((a) => a.textContent.includes("Pick a database"))`;
		await browser.wait(`${row} !== undefined`);
		await browser.evaluate(`${row}.click()`);

		// The words, then the drawing in the same answer, and none of its source.
		await browser.type(BOX, "SQLite or Postgres?");
		await browser.click(SEND);
		await browser.wait(`${drawings}.length === 1 && ${drawings}[0].dataset.visualsDrawing === "done"`);
		await browser.wait(`${button("Use SQLite")} !== undefined`);
		assert.equal(
			await browser.evaluate(
				`${drawings}[0].closest("[data-transcript-answer]").textContent.includes("Use SQLite. You have one writer")`,
			),
			true,
		);
		assert.equal(
			await browser.evaluate(`document.querySelector("[data-transcript]").innerText.includes("root =")`),
			false,
		);
		await shot("choice");

		// A press is the person's message, and the next answer a form.
		await browser.evaluate(`${button("Use SQLite")}.click()`);
		await browser.wait(`${mine}.includes("Use SQLite")`);
		// The choice made stands alone, and can be made again.
		const first = `${drawings}[0].innerText`;
		await browser.wait(`${first}.includes("Use SQLite") && !${first}.includes("Postgres\\n")`);
		await shot("picked");
		await browser.wait(`${drawings}.length === 2 && ${button("Build the export")} !== undefined`);
		await browser.wait(`${drawings}[1].dataset.visualsDrawing === "done"`);
		await shot("form");
		const pick = (text: string) =>
			browser.evaluate(
				`(() => { const found = [...${drawings}[1].querySelectorAll("label, [role=radio], [role=checkbox], button")].find((one) => one.textContent.includes(${JSON.stringify(text)})); found.click(); })()`,
			);
		await pick("Ready to print");
		await pick("With refunds");
		await shot("form-filled");
		await browser.evaluate(`${button("Build the export")}.click()`);
		await browser.wait(`${mine}.includes("File format: PDF") && ${mine}.includes("With refunds: yes")`);

		// Sent, the form folds to what it said; it opens again as it was, and can be left as sent.
		const fold = `${drawings}[1].querySelector("[data-visuals-sent]")`;
		const formShows = `${drawings}[1].querySelector("[role=form]").checkVisibility()`;
		await browser.wait(`${fold} !== null && !${formShows}`);
		assert.match(await browser.evaluate(`${fold}.innerText`), /Build the export[\s\S]*PDF[\s\S]*yes/);
		await browser.evaluate(`${drawings}[1].scrollIntoView({ block: "center" })`);
		await shot("folded");
		const inFold = (text: string) =>
			browser.evaluate(
				`[...${drawings}[1].querySelectorAll("button")].find((one) => one.textContent.trim() === ${JSON.stringify(text)}).click()`,
			);
		await inFold("Revise");
		await browser.wait(`${formShows} && ${fold} === null`);
		await shot("revising");
		await inFold("Keep what I sent");
		await browser.wait(`!${formShows} && ${fold} !== null`);

		// Figures with their totals worked out, on a phone too and in the dark.
		await browser.wait(`${drawings}.length === 3 && ${drawings}[2].innerText.includes("$23.40")`);
		await browser.wait(`${drawings}[2].querySelector("svg") !== null`);
		assert.equal(
			await browser.evaluate(
				`${drawings}[2].getBoundingClientRect().width === ${drawings}[2].closest("[data-transcript-markdown]").getBoundingClientRect().width`,
			),
			true,
			"as wide as the answer",
		);
		await shot("chart");
		await browser.size(PHONE);
		await browser.reload();
		await browser.wait(`${drawings}.length > 0 && document.body.innerText.includes("$23.40")`);
		// Drawn anew, their rows are higher than their source was: the conversation still opens at its end.
		await browser.wait(
			`(() => { const last = [...document.querySelectorAll('[data-transcript-answer="final"]')].at(-1).getBoundingClientRect(); return last.bottom > 0 && last.bottom <= innerHeight; })()`,
		);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		// Still folded after a reload, with what was filled in: revised and sent again, the last one shows.
		await browser.wait(`${fold} !== null && !${formShows}`);
		await inFold("Revise");
		await pick("With refunds");
		await browser.evaluate(`${button("Build the export")}.click()`);
		await browser.wait(`/With refunds\\s+no/.test(${fold}?.innerText) && !${formShows}`);
		assert.match(await browser.evaluate(`${fold}.innerText`), /PDF/, "kept over the reload");
		await browser.wait(`${drawings}.at(-1).innerText.includes("Was 9 s")`);
		await browser.evaluate(`${drawings}.at(-1).scrollIntoView({ block: "end" })`);
		await shot("phone");
		await browser.evaluate(`document.documentElement.dataset.colorScheme = "dark"`);
		await shot("phone-dark");
		await browser.evaluate("delete document.documentElement.dataset.colorScheme");
		await browser.size(DESKTOP);

		// A calculator follows its slider, with nothing asked.
		await browser.type(BOX, "What if I add seats?");
		await browser.click(SEND);
		await browser.wait(`${drawings}.at(-1).innerText.includes("Monthly $75")`);
		await browser.wait(`${drawings}.at(-1).dataset.visualsDrawing === "done"`);
		await browser.evaluate(`${drawings}.at(-1).querySelector("input[type=range]").focus()`);
		await browser.call("Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "End",
			code: "End",
			windowsVirtualKeyCode: 35,
		});
		await browser.wait(
			`${drawings}.at(-1).innerText.includes("Monthly $450") && ${drawings}.at(-1).innerText.includes("Over budget by $150")`,
		);
		// What is ticked off stays so, and a text is copied, with nothing asked either.
		await browser.evaluate(
			`window.copied = ""; navigator.clipboard.writeText = async (text) => { window.copied = text; }`,
		);
		await browser.evaluate(`${button("Copy it")}.click()`);
		await browser.wait(`window.copied === "30 seats"`);
		const ticked = `getComputedStyle([...${drawings}.at(-1).querySelectorAll("*")].findLast((one) => one.textContent === "Ask finance")).textDecorationLine === "line-through"`;
		assert.equal(await browser.evaluate(ticked), false);
		await browser.evaluate(
			`[...${drawings}.at(-1).querySelectorAll("button, [role=button]")].find((one) => one.textContent.trim() === "Ask finance").click()`,
		);
		await browser.wait(ticked);
		await shot("calculator");

		// Code is code, and a drawing that can't be drawn shows what was written.
		await browser.type(BOX, "And code?");
		await browser.click(SEND);
		await browser.wait(`document.body.innerText.includes("const root = 1;")`);
		await browser.wait(
			`document.querySelector("[data-visuals-visual='failed']")?.innerText.includes("root = Col(") === true`,
		);
		await shot("code");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
