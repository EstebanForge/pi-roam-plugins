// The replies turned off and on in the conversation's menu as a person does, on a phone and a desktop, beside Visuals,
// whose drawn next steps go with them: nothing of them is left, in the answer neither.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; REPLIES_SHOTS=<folder> keeps screenshots.
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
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
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { MyChoice } from "../contract.ts";
import { flipIn } from "./menu.ts";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const BOX = "[data-coding-session] [data-message]";
const REPLIES = ["Commit it", "Test it on a phone first", "Now fix the footer overlap"];
const KEY = "Shall I commit it, or test it on a phone first?";
const SCRIPT = [
	JSON.stringify({ key: KEY, replies: REPLIES, press: "Commit it" }),
	`The cart drawer no longer flickers: its height was measured before the font had loaded.\n\nThe tests pass on this machine. ${KEY}`,
	'Here is what changed.\n\n```openui-lang\nroot = Col([facts, Ask(["Show the diff", "Commit both"])])\nfacts = Card([Caption("Tests"), Title("24", "xl"), Badge("All pass", "success")])\n```',
	"Committed as 3f2a91c.",
];

const pills = (...texts: string[]) =>
	`JSON.stringify([...document.querySelectorAll("[data-replies-reply]")].map((pill) => pill.textContent)) === ${JSON.stringify(JSON.stringify(texts))}`;
const there = (selector: string) => `(document.querySelector(${JSON.stringify(selector)}) !== null)`;
const says = (text: string) => `document.body.textContent.includes(${JSON.stringify(text)})`;
/** Nothing of the plugin, nor of what stands with it. */
const NOTHING = `!${there("[data-replies], [data-replies-reply], [data-replies-mark]")}`;
/** Where Pi's icons and the message box stand, from the window's foot. */
const DOCK = `JSON.stringify(["[data-coding-here]", "[data-composer-field]"].map((one) => { const { left, right, top, bottom } = document.querySelector("[data-coding-session] " + one).getBoundingClientRect(); return [left, right, innerHeight - top, innerHeight - bottom].map(Math.round); }))`;

async function walk(viewport: Viewport, signal: AbortSignal) {
	const phone = viewport === PHONE;
	const page = await openPage(
		{
			plugins: [at("../"), at("../../visuals/"), TEST_MODEL_PROVIDER],
			leaveOut: ["onboarding"],
			as: owner,
			viewport,
			colorScheme: "light",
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
		for (const scheme of ["light", "dark"] as const) {
			await browser.colorScheme(scheme);
			await pause(700);
			const file = `switch-${phone ? "phone" : "desktop"}-${name}-${scheme}.png`;
			await browser.screenshot(join(process.env.REPLIES_SHOTS, file));
		}
		await browser.colorScheme("light");
	};
	try {
		const session = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: SCRIPT }, ctx);
			const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } } as const;
			const by = { kind: "person", person: page.as.person } as const;
			return (await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Cart", input, by }, ctx))
				.workspace;
		}, context);
		const say = async (text: string) => {
			await browser.type(BOX, text);
			await browser.wait(there("[data-composer-send]:not([data-disabled], :disabled)"));
			await browser.click("[data-coding-session] [data-composer-send]");
		};
		const flip = (stands: "on" | "off", name: string) =>
			flipIn(browser, session, stands, { phone, shot: () => shot(name) });

		await page.open(`/at/w/${session}?app=${CodingApp}`);
		await browser.wait(there(BOX));
		await browser.wait(there("[data-coding-session] [data-coding-here]"));
		await pause(300);
		const bare = await browser.evaluate<string>(DOCK);
		await say("Fix the cart flicker.");
		await browser.wait(pills(...REPLIES));
		await say("Go on.");
		await browser.wait(says("no longer flickers"));
		await browser.wait(`${pills(...REPLIES)} && ${there("[data-replies-mark]")}`);
		await browser.evaluate("document.activeElement.blur()");
		await shot("on");

		// By chat, or on another device: they go from the open page at once, and the arrow with them.
		const choose = async (on: boolean) =>
			(await server.client(page.as, context)).root(
				async (ctx) => (await ctx.get(MyChoice, {})).set({ session: sessionOf(session), on }, ctx),
				context,
			);
		await choose(false);
		await browser.wait(NOTHING);
		await choose(true);
		await browser.wait(pills(...REPLIES));

		await flip("on", "menu-on");
		await browser.wait(NOTHING);
		await browser.wait(`${DOCK} === ${JSON.stringify(bare)}`);
		await shot("off");
		await browser.reload();
		await browser.wait(says("no longer flickers"));
		await pause(800);
		assert.equal(
			await browser.evaluate(`${NOTHING} && ${DOCK} === ${JSON.stringify(bare)}`),
			true,
			"kept over a reload",
		);

		// What an answer brings along is off too, and not back in the answer.
		await say("What changed?");
		await browser.wait(`${says("Here is what changed.")} && ${there("[data-visuals-ask]")}`);
		await pause(800);
		const ask = `document.querySelector("[data-visuals-ask]").checkVisibility()`;
		assert.deepEqual(await browser.evaluate(`[${NOTHING}, ${ask}]`), [true, false]);
		await browser.evaluate("document.activeElement.blur()");
		await shot("off-drawn");

		await flip("off", "menu-off");
		await browser.wait(`${pills("Show the diff", "Commit both")} && !${ask}`);
		await say("Commit both");
		await browser.wait(says("Committed as 3f2a91c."));
		await browser.wait(pills(...REPLIES));
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await close();
	}
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Screenshots take a while. */
const timeout = process.env.REPLIES_SHOTS === undefined ? 45_000 : 110_000;

describe("the replies' switch", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	for (const viewport of [PHONE, DESKTOP])
		it(`on a ${viewport === PHONE ? "phone" : "desktop"}`, { timeout }, (t) => walk(viewport, t.signal));
});
