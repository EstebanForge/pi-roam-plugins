// The icons at the end of the replies' row: the agents' Admin, Private and Share, on a phone and a desktop.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; REPLIES_SHOTS=<folder> keeps screenshots.
import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, NO_TIME, SIGN_IN_STORAGE, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	Browser,
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	person,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BOX = "[data-coding-session] [data-message]";
const REPLIES = ["Show me the Archive so I can restore one", "Which five sessions still work?", "Archive those too"];
const ANSWER = "Both are archived. Besides this conversation, the project lists only the five sessions still working.";
const LAST = "The Archive holds both.";
const SCRIPT = [
	JSON.stringify({ key: null, replies: REPLIES }),
	`${"The list was long, and most of it was done.\n\n".repeat(20)}${ANSWER}`,
	callAnswer("codemode", {
		code: `await tools.pi__subagents__tools__spawn({ name: "Archive reader", task: "Read the archive." });`,
	}),
	LAST,
];

type Rect = { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number };
type Seen = {
	readonly width: number;
	readonly scrollWidth: number;
	/** What is drawn of each icon, from left to right; the bolt's count is one too. */
	readonly icons: readonly (Rect & { readonly what: string })[];
	readonly buttons: readonly (Rect & { readonly hit: boolean })[];
	readonly pills: Rect | null;
	readonly pill: Rect | null;
	readonly field: Rect;
	/** The last answer's foot, with the list at its end. */
	readonly foot: Rect | null;
	readonly line: Rect;
};

/** What of the dock is drawn where. */
const SEE = `(() => {
	for (let up = document.querySelector("[data-transcript]"); up; up = up.parentElement) up.scrollTop = up.scrollHeight;
	const rect = (one) => { if (!one) return null; const { left, right, top, bottom } = one.getBoundingClientRect(); return { left, right, top, bottom }; };
	const one = (selector) => document.querySelector("[data-coding-session] " + selector);
	const bolt = one("[data-coding-elevated]"), here = one("[data-coding-here]");
	const icons = [];
	const add = (what, element) => element && icons.push({ what, ...rect(element) });
	if (bolt) {
		add("bolt", bolt.querySelector("svg"));
		const words = document.createRange();
		words.selectNodeContents(document.createTreeWalker(bolt, NodeFilter.SHOW_TEXT).nextNode());
		add("count", words);
	}
	add("lock", here.querySelector('[data-coding-here-glyph="lock"] svg'));
	add("part", here.querySelector("[data-coding-here-part]"));
	add("share", here.querySelector('[data-coding-here-glyph="share"] svg'));
	const buttons = [bolt, here].filter(Boolean).map((button) => {
		const r = rect(button);
		return { ...r, hit: button.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)) };
	});
	return {
		width: innerWidth, scrollWidth: document.documentElement.scrollWidth, icons, buttons,
		pills: rect(one("[data-replies] fieldset")), pill: rect(one("[data-replies-reply]")),
		field: rect(one("[data-composer-field]")), foot: rect([...document.querySelectorAll("[data-transcript-answer-foot]")].at(-1)),
		line: rect(here.parentElement),
	};
})()`;

/**
 * By a hair: on a phone an answer's foot is an empty box of 1px, at whatever fraction of one its words end.
 */
const clear = ({ foot, line, field }: Seen) =>
	foot === null || foot.bottom <= (line.bottom > line.top ? line : field).top + 1.5;

/** What is drawn once it no longer moves: after a new size or words the list takes a moment to find its end again. */
async function rested(browser: Browser): Promise<Seen> {
	let last = "";
	for (let tries = 0; ; tries++) {
		const seen = await browser.evaluate<Seen>(SEE);
		const now = JSON.stringify(seen);
		if ((now === last && clear(seen)) || tries === 30) return seen;
		last = now;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

/** What holds wherever the icons stand. */
function whole(seen: Seen, at: string) {
	assert.ok(seen.scrollWidth <= seen.width, `${at}: the page is no wider than the screen`);
	for (const icon of seen.icons)
		assert.ok(
			icon.left >= 0 && icon.right <= seen.field.right + 1,
			`${at}: the ${icon.what} is inside the box's edge`,
		);
	for (const button of seen.buttons) {
		assert.ok(button.hit, `${at}: a press reaches each`);
		assert.ok(button.left >= 0 && button.right <= seen.width, `${at}: each button is on the screen`);
	}
	seen.icons.slice(1).forEach((icon, i) => {
		assert.ok(icon.left >= (seen.icons[i] as Rect).right, `${at}: the ${icon.what} is clear of the one before`);
	});
	assert.ok(clear(seen), `${at}: the answer's end is clear of them`);
}

const middle = (one: Rect) => (one.top + one.bottom) / 2;

/** `whole`, and level with the pills, at the row's end. */
const inRow =
	(...what: readonly string[]) =>
	(seen: Seen, at: string) => {
		whole(seen, at);
		assert.deepEqual(
			seen.icons.map((icon) => icon.what),
			what,
			at,
		);
		assert.ok(seen.pills !== null && seen.pill !== null, at);
		for (const icon of seen.icons)
			assert.ok(Math.abs(middle(icon) - middle(seen.pill)) <= 1, `${at}: the ${icon.what} is level with the pills`);
		assert.ok(Math.abs((seen.icons.at(-1) as Rect).right - seen.field.right) <= 3, `${at}: they end with the box`);
		assert.ok(
			seen.pills.right <= Math.min(...seen.buttons.map((button) => button.left)) + 0.5,
			`${at}: the pills stop`,
		);
		assert.ok(seen.pills.right - seen.pills.left >= 150, `${at}: the pills keep room`);
		const [count, lock, share] = seen.icons.slice(-3);
		if (count !== undefined && lock !== undefined && share !== undefined)
			assert.ok(Math.abs(share.left - lock.right - (lock.left - count.right)) <= 1, `${at}: evenly spaced`);
	};

/** `whole`, and one line right over the pills. */
const over = (seen: Seen, at: string) => {
	whole(seen, at);
	assert.ok(seen.pills !== null, at);
	const middles = seen.icons.map(middle);
	assert.ok(Math.max(...middles) - Math.min(...middles) <= 2, `${at}: one line`);
	const gap = seen.pills.top - seen.line.bottom;
	assert.ok(gap >= 0 && gap <= 9, `${at}: right over the pills, not ${gap}px`);
};

/** A Private session's whole life in the dock, from no replies to a subagent's bar. */
async function walk(viewport: Viewport, signal: AbortSignal) {
	const page = await openPage(
		{
			plugins: [ROOT, TEST_MODEL_PROVIDER],
			leaveOut: ["onboarding"],
			as: owner,
			viewport,
			colorScheme: "light",
		},
		context,
	);
	const { browser, server } = page;
	const widths = viewport.phone ? [320, 375, 390, 420] : [800, 1280];
	const by = { kind: "person", person: page.as.person } as const;
	let guest: Browser | undefined;
	let closing: Promise<unknown> | undefined;
	const close = () => {
		closing ??= Promise.allSettled([guest?.close(), page.close(context)]);
		return closing;
	};
	// A test that ran out of time still waits in its page: closed, it ends, and the process with it.
	signal.addEventListener("abort", close);
	if (signal.aborted) await close();
	/** Looks at the dock at each width. */
	const look = async (name: string, check: (seen: Seen, at: string) => void) => {
		for (const width of widths) {
			await browser.size({ ...viewport, width });
			await browser.wait(`innerWidth === ${width}`);
			const at = `${name}, ${width}px`;
			if (process.env.REPLIES_SHOTS !== undefined && width !== 375 && width !== 390) {
				await new Promise((resolve) => setTimeout(resolve, 250));
				const file = `${name}-${width}`.replaceAll(" ", "-");
				await browser.screenshot(join(process.env.REPLIES_SHOTS, `${file}-light.png`));
				await browser.colorScheme("dark");
				await new Promise((resolve) => setTimeout(resolve, 250));
				await browser.screenshot(join(process.env.REPLIES_SHOTS, `${file}-dark.png`));
				await browser.colorScheme("light");
			}
			const seen = await rested(browser);
			check(seen, at);
		}
	};
	try {
		const { session, untouched, places } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script: SCRIPT }, ctx);
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const places: WorkspaceId[] = [];
			for (let i = 0; i < 12; i++) {
				const input = { folder: "/tmp", model };
				const project = { workspace: pi, name: `Shop ${i + 1}`, input, by };
				places.push((await makeWorkspace(things, Project, project, ctx)).workspace);
			}
			const make = async (name: string) => {
				const input = { workspace: places[0] as WorkspaceId, name, input: { model }, by };
				return (await makeWorkspace(things, SessionWorkspace, input, ctx)).workspace;
			};
			return { places, session: await make("Conversation"), untouched: await make("Untouched") };
		}, context);
		const store = await thingsStore(server.host, context);
		/** The agents of `session` get Admin at `there`, which makes their session Private. */
		const elevate = async (session: WorkspaceId, there: readonly WorkspaceId[]) => {
			const party = { kind: "agent", session: ids.session(session) } as const;
			for (const workspace of there) await store.elevate({ workspace, party, until: NO_TIME, by }, context);
		};
		const say = async (text: string) => {
			await browser.type(BOX, text);
			await browser.wait(`document.querySelector("[data-composer-send]:not([data-disabled], :disabled)") !== null`);
			await browser.click("[data-coding-session] [data-composer-send]");
		};
		const pills = `document.querySelectorAll("[data-replies-reply]").length === ${REPLIES.length}`;
		const says = (text: string) => browser.wait(`document.body.textContent.includes(${JSON.stringify(text)})`);
		const there = (selector: string) => browser.wait(`document.querySelector(${JSON.stringify(selector)}) !== null`);

		await elevate(untouched, places.slice(0, 1));
		await page.open(`/at/w/${untouched}?app=${CodingApp}`);
		await there(BOX);
		await there(`[data-coding-elevated="1"]`);
		await there(`[data-coding-here-glyph="lock"]`);
		await look("no replies", whole);
		await page.open(`/at/w/${session}?app=${CodingApp}`);
		await there(BOX);
		await say("Hello");
		await browser.wait(pills);
		await say("Archive Hold-to-edit too");
		await says(ANSWER);
		await browser.wait(pills);
		await look("alone", inRow("share"));
		await store.setPrivate({ workspace: session, private: true }, context);
		await there(`[data-coding-here-glyph="lock"]`);
		await look("lock", inRow("lock", "share"));
		// A row whose actions all turned out not to fit: the icons stand over the box as with no row.
		await browser.evaluate(`(() => {
			const row = document.querySelector("[data-replies] fieldset");
			window.taken = [...row.children];
			row.replaceChildren();
		})()`);
		await look("empty row", (seen, at) => {
			whole(seen, at);
			for (const icon of seen.icons)
				assert.ok(icon.bottom <= seen.field.top, `${at}: the ${icon.what} is over the box`);
		});
		await browser.evaluate(`document.querySelector("[data-replies] fieldset").replaceChildren(...window.taken)`);
		await elevate(session, places.slice(0, 1));
		await there(`[data-coding-elevated="1"]`);
		await there(`[data-coding-here-glyph="lock"]`);
		await look("private", inRow("bolt", "count", "lock", "share"));
		await elevate(session, places.slice(1));
		await there(`[data-coding-elevated="12"]`);
		await look("twelve", inRow("bolt", "count", "lock", "share"));
		// Each still opens what it opens.
		for (const [icon, title] of [
			["[data-coding-elevated]", "Admin"],
			["[data-coding-here]", "Share"],
		] as const) {
			// A phone's sidebar is a dialog too, out of sight.
			const open = `[...document.querySelectorAll('[role="dialog"]')].some((one) => (one.ariaLabel + one.textContent).includes("${title}") && one.checkVisibility() && one.getBoundingClientRect().left >= 0)`;
			await browser.click(icon);
			await browser.wait(open);
			// A sheet on a phone, which Back closes.
			await (viewport.phone ? browser.back() : browser.escape());
			await browser.wait(`!${open}`);
		}
		const kim = await person(server, { name: "Kim Alexandrowitsch", in: [session] }, context);
		await there(`[data-coding-here-part="access"]`);
		await look("access", over);
		const issued = await server.host.root(
			async (ctx) =>
				(await ctx.get(SignIns, {})).issue(
					{
						person: kim.person,
						name: kim.name,
						provider: "test",
						subject: kim.person,
						label: "browser test",
						kind: "browser",
					},
					ctx,
				),
			context,
		);
		guest = await Browser.start();
		await guest.size(DESKTOP);
		await guest.open(`${page.origin}/_pi-roam/signed-in`);
		await guest.evaluate(`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(issued.token)})`);
		await guest.open(`${page.origin}/at/w/${session}?app=${CodingApp}`);
		await there(`[data-coding-here-part="here"]`);
		await look("names", over);
		await say("Start a reader");
		await says(LAST);
		await there("[data-subagents-bar]");
		await browser.wait(pills);
		await look("subagents", over);
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	} finally {
		await close();
	}
}

/** Screenshots take a while. */
const timeout = process.env.REPLIES_SHOTS === undefined ? 45_000 : 110_000;

describe("the icons beside the replies", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	for (const viewport of [PHONE, DESKTOP])
		it(`on a ${viewport.phone ? "phone" : "desktop"}`, { timeout }, (t) => walk(viewport, t.signal));
});
