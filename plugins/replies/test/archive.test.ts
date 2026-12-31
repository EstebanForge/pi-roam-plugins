// Archive on a pill as a person meets it: a finished thread, a press, no message, the session away and back again. On a
// phone and a desktop. And that it isn't offered where it would be refused.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; REPLIES_SHOTS=<folder> keeps screenshots.
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const BOX = "[data-coding-session] [data-message]";
const PILL = '[data-replies-action="estebanforge.replies.archive"]';
const SCRIPT = [
	JSON.stringify({ open: [], close: null, replies: ["Now fix the footer too"], key: null }),
	"The prompts about files should stop. Pi will also start through the launcher at login.",
];
const there = (selector: string) => `(document.querySelector(${JSON.stringify(selector)}) !== null)`;
const says = (text: string) => `document.body.textContent.includes(${JSON.stringify(text)})`;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function walk(viewport: Viewport, signal: AbortSignal) {
	const phone = viewport === PHONE;
	const page = await openPage(
		{
			plugins: [at("../"), TEST_MODEL_PROVIDER],
			leaveOut: ["onboarding"],
			as: owner,
			viewport,
			colorScheme: "dark",
		},
		context,
	);
	const { browser, server } = page;
	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= page.close(context);
		return closing;
	};
	// A test that ran out of time still waits in its page: closed, it ends, and the process with it.
	signal.addEventListener("abort", () => void close().catch(() => {}));
	const shot = async (name: string) => {
		if (process.env.REPLIES_SHOTS === undefined) return;
		await pause(700);
		const file = `archive-${phone ? "phone" : "desktop"}-${name}.png`;
		await browser.screenshot(join(process.env.REPLIES_SHOTS, file));
	};
	try {
		const session = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: SCRIPT }, ctx);
			const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } } as const;
			const by = { kind: "person", person: page.as.person } as const;
			const name = "Full Disk Access for Pi";
			return (await makeWorkspace(things, SessionWorkspace, { workspace: pi, name, input, by }, ctx)).workspace;
		}, context);
		const row = `[data-coding-row="${session}"]`;
		const said = () =>
			server.host.root(
				async (ctx) =>
					(await (await ctx.get(SessionControl, { session: sessionOf(session) })).answer({ entries: 60 }, ctx))
						.answers.length,
				context,
			);
		const sidebar = async () => {
			if (phone) await browser.click("[data-coding-rail-open]");
			await browser.wait(there("[data-coding-rail]"));
			await pause(400);
		};

		// From the sidebar into the session, as a person goes.
		await page.open(`/?app=${CodingApp}`);
		await sidebar();
		await browser.wait(there(row));
		await browser.click(`${row} [data-coding-row-name]`);
		await browser.wait(there(BOX));
		const say = async (text: string) => {
			await browser.type(BOX, text);
			await browser.wait(there("[data-composer-send]:not([data-disabled], :disabled)"));
			await browser.click("[data-coding-session] [data-composer-send]");
		};
		await say("Why does the Mac ask again and again?");
		await browser.wait(there(PILL));
		await say("Go on.");
		await browser.wait(`${says("at login")} && ${there(PILL)}`);
		await browser.evaluate("document.activeElement.blur()");
		// One row, the end of a finished thread first, words beside it; it looks as no words do.
		assert.deepEqual(
			await browser.evaluate(
				`[...document.querySelectorAll("[data-replies] button")].map((one) => [one.textContent, one.querySelector("[data-replies-reply-arrow]") !== null])`,
			),
			[
				["Archive", false],
				["Now fix the footer too", true],
			],
		);
		await shot("pill");

		// Held it writes nothing.
		const box = await browser.box(PILL);
		const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const touch = (type: string, touchPoints: readonly object[]) =>
			browser.call("Input.dispatchTouchEvent", { type, touchPoints });
		if (phone) {
			await touch("touchStart", [point]);
			await pause(600);
			await touch("touchCancel", []);
		} else {
			// Not let go over it: that is a press.
			await browser.call("Input.dispatchMouseEvent", {
				type: "mousePressed",
				button: "left",
				clickCount: 1,
				...point,
			});
			await pause(600);
			await browser.call("Input.dispatchMouseEvent", {
				type: "mouseReleased",
				button: "left",
				clickCount: 1,
				x: 2,
				y: 2,
			});
		}
		assert.equal(await browser.evaluate(`document.querySelector("${BOX}").textContent`), "");
		const before = await said();

		await browser.click(PILL);
		await browser.wait(there("[data-replies-done]"));
		await browser.wait(`!${there(`[data-coding-session="${session}"]`)}`);
		await browser.wait(there("[data-replies-done-undo]"));
		assert.match(
			await browser.evaluate(`document.querySelector("[data-replies-done]").textContent`),
			/^Archived\s*Undo$/,
		);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
		await shot("archived");
		const away = () =>
			server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				return (await things.archivedOf({ workspaces: [session] }, ctx)).some(({ archived }) => archived);
			}, context);
		assert.equal(await away(), true);

		await browser.click("[data-replies-done-undo]");
		await browser.wait(there(`[data-coding-session="${session}"]`));
		await browser.wait(`${says("at login")} && !${there("[data-replies-done]")}`);
		assert.equal(await away(), false);
		// Nothing was said to the agent on the way.
		assert.equal(await said(), before);
		await browser.wait(there(PILL));
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await close();
	}
}

/** Screenshots take a while. */
const timeout = process.env.REPLIES_SHOTS === undefined ? 45_000 : 110_000;

describe("Archive on a pill", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	for (const viewport of [PHONE, DESKTOP])
		it(`on a ${viewport === PHONE ? "phone" : "desktop"}`, { timeout }, (t) => walk(viewport, t.signal));
});
