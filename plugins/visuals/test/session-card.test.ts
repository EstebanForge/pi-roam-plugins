// A session named in an answer: its card says how the session is now, and a press opens it on its own page. On a phone.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN. VISUALS_SHOTS=<folder> keeps pictures, light and dark.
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
	callAnswer,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const SHOTS = process.env.VISUALS_SHOTS;
const BOX = "[data-coding-session] [data-message]";
const CARDS = "[data-visuals-drawing='done'] [data-visuals-session-card]";

it("a session's card says how it is, and opens it", { skip: BROWSER_SKIP, timeout: 45_000 }, async () => {
	const page = await openPage(
		{
			plugins: [at("../"), TEST_MODEL_PROVIDER],
			as: owner,
			viewport: PHONE,
			colorScheme: "dark",
		},
		context,
	);
	const { browser, server } = page;
	try {
		const by = { kind: "person", person: page.as.person } as const;
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const make = async (name: string, script: readonly string[]) => {
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, name, script }, context);
			const input = {
				workspace: pi,
				name,
				input: { model: { provider, model: ids.model("faux-1"), thinking: "off" } },
				by,
			} as const;
			return server.host.root(
				async (ctx) => (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, input, ctx)).workspace,
				context,
			);
		};
		const say = async (session: WorkspaceId, words: string) => {
			await page.open(`/at/w/${session}?app=${CodingApp}`);
			await browser.wait(`document.querySelector("${BOX}") !== null`);
			await browser.evaluate(`document.querySelector("${BOX}").focus()`);
			await browser.type(BOX, words);
			await browser.click("[data-coding-session] [data-composer-send]");
			await browser.wait(`document.querySelector("[data-transcript-user]") !== null`);
		};
		const works = await make("Works", [callAnswer("bash", { command: "sleep 40" }), "Done."]);
		const rests = await make("Rests", ["Fine."]);
		const answers = await make("Answers", [
			"Seen already.",
			callAnswer("bash", { command: "sleep 3" }),
			"It is done.",
		]);
		const drawn = [
			`root = Col([a, b, c])`,
			`a = SessionCard("Blood Roam Linux support and approvals", "pi:${works}", "The port to Linux")`,
			`b = SessionCard("Alfred: big figure in the popup", "pi:${answers}", "He stands at the top on every page")`,
			`c = SessionCard("Mac-first Blood port, coordinated", "pi:${rests}", "The main port")`,
		].join("\n");
		const asks = await make("Asks", [`Three are open.\n\n\`\`\`openui-lang\n${drawn}\n\`\`\``]);
		const begun = `document.body.textContent.includes("sleep")`;
		await say(works, "Go on");
		await browser.wait(begun);
		// One answer read, then one that comes while the person is elsewhere.
		await say(answers, "Begin");
		await browser.wait(`document.body.textContent.includes("Seen already.")`);
		await say(answers, "Go on");
		await browser.wait(begun);
		await say(asks, "How is everything?");
		const states = `[...document.querySelectorAll("${CARDS}")].map((card) => card.dataset.visualsSessionCard).join()`;
		await browser.wait(`${states} === "working,answered,rests"`);
		assert.deepEqual(server.errors, []);
		const boxes = await browser.evaluate<{ top: number; bottom: number }[]>(
			`[...document.querySelectorAll("${CARDS}")].map((card) => card.getBoundingClientRect().toJSON())`,
		);
		for (const [nth, { top, bottom }] of boxes.entries()) {
			assert.ok(bottom - top >= 60, "a finger's room");
			if (nth > 0) assert.equal(Math.round(top - (boxes[nth - 1]?.bottom ?? 0)), 8, "one set");
		}
		if (SHOTS !== undefined)
			for (const scheme of ["light", "dark"]) {
				await browser.evaluate(`document.documentElement.dataset.colorScheme = "${scheme}"`);
				await new Promise((resolve) => setTimeout(resolve, 700));
				await browser.screenshot(join(SHOTS, `session-cards-${scheme}.png`));
			}
		await browser.click(`${CARDS}[data-visuals-session-card="rests"]`);
		await browser.wait(`location.pathname.includes("${rests}") && document.querySelector("${BOX}") !== null`);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
