// A conversation full of drawings opens at its end, as any other: its blocks become drawings of other heights while Pi's list
// takes its place. Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { ANSWERS } from "./answers.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("opens at its end, however many drawings are in it", { skip: BROWSER_SKIP, timeout: 45_000 }, async ({ signal }) => {
	const page = await openPage(
		{ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport: PHONE, colorScheme: "light" },
		context,
	);
	const { browser, server } = page;
	let closed: Promise<unknown> | undefined;
	const close = () => {
		closed ??= page.close(context);
		return closed;
	};
	signal.addEventListener("abort", () => void close());
	try {
		const script = [...ANSWERS, ...ANSWERS];
		const session = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const workspace = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace, by: page.as, script }, context);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const by = { kind: "person", person: page.as.person } as const;
			return (
				await makeWorkspace(things, SessionWorkspace, { workspace, name: "Figures", input: { model }, by }, ctx)
			).workspace;
		}, context);
		const author = { kind: "person", person: page.as.person, name: "You" } as const;
		for (const at of script.keys()) {
			await server.host.root(async (ctx) => {
				const agent = await ctx.get(SessionControl, { session: sessionOf(session) });
				await agent.send({ text: "Go on", author, requestId: `said-${at}`, whenBusy: "followUp" }, ctx);
			}, context);
			const state = () =>
				server.host.root(
					async (ctx) =>
						(await (await ctx.get(SessionControl, { session: sessionOf(session) })).answer({}, ctx)).state,
					context,
				);
			while ((await state()) === "working") await new Promise((next) => setTimeout(next, 30));
		}
		// How high the list is as its first block is taken over, and whenever something is put into a drawing: a part that
		// measures itself just then has the browser lay all of it out.
		await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `window.heights = [];
			const high = () => heights.push(document.querySelector("[data-transcript-scroller]").scrollHeight);
			const { append } = Element.prototype;
			Element.prototype.append = function (...all) {
				if (all[0]?.dataset?.visualsVisualHost !== undefined && heights.length === 0) high();
				return append.apply(this, all);
			};
			const put = Node.prototype.appendChild;
			Node.prototype.appendChild = function (child) {
				if (this.closest?.("[data-visuals-visual-host]")) high();
				return put.call(this, child);
			};`,
		});
		for (let time = 0; time < 2; time++) {
			await page.open(`/at/w/${session}?app=${CodingApp}`);
			await browser.wait(`document.querySelectorAll("[data-visuals-drawing=done]").length > 5`);
			await new Promise((next) => setTimeout(next, 600));
			const left = await browser.evaluate<number>(
				`(() => { const list = document.querySelector("[data-transcript-scroller]"); return Math.round(list.scrollHeight - list.clientHeight - list.scrollTop); })()`,
			);
			assert.ok(left <= 4, `${left} from its end`);
			const [before = 0, ...since] = await browser.evaluate<number[]>("window.heights");
			assert.ok(since.length > 5);
			assert.ok(Math.min(...since) >= before - 1, `${before} high, and ${Math.min(...since)} on the way`);
		}
		assert.deepEqual(browser.errors, []);
	} finally {
		await close();
	}
});
