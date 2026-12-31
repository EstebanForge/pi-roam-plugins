// Notifications as a person meets them: the quiet offer after something came while they were away, turning them on, what
// shows on the device and where a press leads. The service worker and its notifications are the browser's own; only the
// push service is a stand-in, as no browser of a test reaches one. Skipped without PI_ROAM_BROWSER_TESTS=1 and
// CHROMIUM_BIN; NOTIFY_SHOTS=<folder> keeps screenshots, NOTIFY_BESIDE=<name> runs sibling plugins alongside.
// roam-test: service worker (it shows the notifications)
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, it, type TestContext } from "node:test";
import { type Ctx, BACKGROUND_CONTEXT as context, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import {
	BROWSER_SKIP,
	openPage,
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";
import { GATHER } from "../rules.ts";
import { Store } from "../store.ts";
import { deviceOn } from "./device.ts";
import { at, pause, piOf, until } from "./pi.ts";
import { receiver } from "./receiver.ts";

const BESIDE = (process.env.NOTIFY_BESIDE?.split(",") ?? [])
	.filter((name) => name !== "")
	.map((name) => at(`../../${name}/`));
const PHONES = {
	narrow: { width: 390, height: 844, phone: true },
	wide: { width: 420, height: 912, phone: true },
} as const;
const DESK = { width: 1280, height: 900, phone: false } as const;

const service = await receiver();
process.env.NOTIFY_PUSH = service.origin;
after(() => service.close());

async function begin(test: TestContext, viewport: Viewport, colorScheme: "light" | "dark", phone?: "safari") {
	const page = await openPage(
		{ plugins: [at("../"), ...BESIDE, TEST_MODEL_PROVIDER], as: owner, viewport, colorScheme },
		context,
	);
	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= page.close(context);
		return closing;
	};
	test.after(close);
	test.signal.addEventListener("abort", () => void close().catch(() => undefined));
	const { browser, server } = page;
	const device = await deviceOn(browser, page.origin, service, phone);
	test.after(() => device.close());
	const shot = async (name: string) => {
		if (process.env.NOTIFY_SHOTS === undefined) return;
		await pause(700);
		await browser.screenshot(join(process.env.NOTIFY_SHOTS, `${name}.png`));
	};
	const narrow = async () => {
		const [wide, has] = await browser.evaluate<[number, number]>(
			"[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
		);
		assert.ok(wide <= has, `nothing wider than the screen: ${wide} in ${has}`);
	};
	const devices = () =>
		server.host.root(
			async (ctx: Ctx<PiRoamPrincipal>) => (await (await ctx.get(Store, {})).devices.all.page({}, 10, ctx)).items,
			context,
		);
	return { ...page, pi: piOf(server, page.as, service), device, shot, narrow, devices };
}
const says = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
const OFFER = "[data-notify-offer]";

describe("on a phone", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	it("offers once, turns on, shows what comes and leads there", async (test) => {
		const { browser, open, origin, pi, device, shot, narrow, devices } = await begin(test, PHONES.narrow, "light");
		const project = await pi.project("Shop", [
			"The cart has Apple Pay now, on phones that have a wallet with a card in it.",
		]);
		const session = await pi.session(project, "Add Apple Pay to the cart");
		const other = await pi.session(project, "Say when it arrives");
		await open(`/at/w/${session}`);
		await browser.wait(`document.querySelector("[data-message]") !== null`);
		await pause(500);
		assert.equal(await browser.evaluate(`document.querySelector("${OFFER}") !== null`), false, "nothing at first");

		// Away, and something comes.
		await device.leave();
		await pi.ask(session, "Add Apple Pay");
		await until("it answered", () => browser.evaluate<boolean>(says("wallet with a card")));
		await device.comeBack();
		await browser.wait(`document.querySelector("${OFFER}") !== null`);
		await narrow();
		await shot("offer");
		assert.equal(await device.asked(), 0, "the browser asks nothing by itself");

		await device.answers("granted");
		await browser.click(`${OFFER} [data-notify-on]`);
		await until("it is on", async () => (await devices()).length === 1);
		await browser.wait(`document.querySelector("${OFFER}") === null`);
		await until("the first one shows", async () => (await device.shown()).length === 1);
		assert.deepEqual(await device.shown(), [
			{ title: "Notifications work", body: "Press one to open it in Pi.", tag: "works" },
		]);

		// Away again, and another session has something.
		await device.leave();
		await pi.ask(other, "Say when it arrives");
		await until("it shows", async () => (await device.shown()).some(({ tag }) => tag === other));
		assert.deepEqual(
			(await device.shown()).filter(({ tag }) => tag === other),
			[
				{
					title: "Say when it arrives",
					body: "The cart has Apple Pay now, on phones that have a wallet with a card in it.",
					tag: other,
				},
			],
		);
		await device.press(other);
		await device.comeBack();
		await browser.wait(`location.href.includes(${JSON.stringify(other)})`);
		await browser.wait(says("Say when it arrives"));
		assert.deepEqual(
			(await device.shown()).filter(({ tag }) => tag !== "works"),
			[],
		);
		assert.ok((await browser.evaluate<string>("location.href")).startsWith(origin));

		// In front of it nothing comes.
		// The other tests' phones share the push service.
		const came = () => service.came.filter(({ path }) => path === device.path).length;
		const before = came();
		await pi.ask(other, "Thanks");
		await pause(GATHER + 2_500);
		assert.equal(came(), before);
		assert.deepEqual(browser.errors, []);
	});

	it("takes a no, and doesn't ask again", async (test) => {
		const { browser, open, pi, device, shot, narrow, devices } = await begin(test, PHONES.wide, "dark");
		const project = await pi.project("Shop", ["Done."]);
		const [session, next] = [await pi.session(project, "Add Apple Pay"), await pi.session(project, "Show the total")];
		const away = async (one: string) => {
			await open(`/at/w/${one}`);
			await browser.wait(`document.querySelector("[data-message]") !== null`);
			await device.leave();
			await pi.ask(one as typeof session, "Do it");
			await until("it answered", () => browser.evaluate<boolean>(says("Done.")));
			await device.comeBack();
		};
		await away(session);
		await browser.wait(`document.querySelector("${OFFER}") !== null`);
		const room = await browser.evaluate<number[]>(
			`[...document.querySelectorAll("${OFFER} button")].map((one) => Number.parseFloat(getComputedStyle(one, "::after").height))`,
		);
		assert.ok(room.length === 2 && room.every((high) => high >= 44), `a finger's room: ${room}`);
		await device.answers("denied");
		await browser.click(`${OFFER} [data-notify-on]`);
		await browser.wait(says("Blocked. Allow them"));
		await narrow();
		await shot("offer-denied");
		assert.deepEqual(await devices(), []);
		await browser.click(`${OFFER} [aria-label="Not now"]`);
		await browser.wait(`document.querySelector("${OFFER}") === null`);
		await away(next);
		await pause(1_000);
		assert.equal(await browser.evaluate(`document.querySelector("${OFFER}") === null`), true);
		assert.equal(await device.asked(), 1);
	});

	it("shows an iPhone the way through its Home Screen", async (test) => {
		const { browser, open, origin, pi, device, shot, narrow } = await begin(test, PHONES.wide, "light", "safari");
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Add Apple Pay");
		await open(`/at/w/${session}`);
		await browser.wait(`document.querySelector("[data-message]") !== null`);
		await device.leave();
		await pi.ask(session, "Add Apple Pay");
		await until("it answered", () => browser.evaluate<boolean>(says("Done.")));
		await device.comeBack();
		await browser.wait(`document.querySelector("${OFFER}") !== null`);
		await browser.click(`${OFFER} [data-notify-on]`);
		await browser.wait(`document.querySelector("[data-notify-steps]") !== null`);
		await narrow();
		await shot("iphone-steps");
		await browser.click("[data-notify-copy]");
		await browser.wait(says("Copied"));
		await shot("iphone-copied");
		const link = await browser.evaluate<string>("window.copied");
		assert.ok(link.startsWith(`${origin}/_pi-roam/sign-in/link/#`), link);

		// Pi on the Home Screen: it starts signed out, with no address bar.
		await device.toHomeScreen();
		await open("/");
		await browser.wait(`document.getElementById("notify-sign-in") !== null`);
		await narrow();
		await shot("iphone-signed-out");
		await browser.type("#notify-sign-in input", "https://elsewhere.example.com/_pi-roam/sign-in/link/#x");
		await browser.click("#notify-sign-in button");
		await browser.wait(says("That isn't a sign-in link for this Pi."));
		await browser.evaluate(
			`(() => { document.querySelector("#notify-sign-in input").value = ${JSON.stringify(link)}; })()`,
		);
		await browser.click("#notify-sign-in button");
		await browser.wait(`document.querySelector("[data-notify-welcome]") !== null`);
		await narrow();
		await shot("iphone-welcome");
		await device.answers("granted");
		await browser.click("[data-notify-welcome] [data-notify-on]");
		await until("the first one shows", async () => (await device.shown()).length === 1);
		await browser.wait(`document.querySelector("[data-notify-welcome]") === null`);
		assert.equal(await device.asked(), 1);
	});
});

const SETTINGS = "/?modal=pi.chrome.me/preferences";
const ROW = { device: "[data-notify-device]", quiet: "[data-notify-quiet]", done: "[data-notify-done]" };

describe("the settings", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	for (const [name, viewport, scheme] of [
		["phone", PHONES.narrow, "dark"],
		["desktop", DESK, "light"],
		["desktop-dark", DESK, "dark"],
	] as const)
		it(`are in Pi's own preferences (${name})`, async (test) => {
			const { browser, open, pi, device, shot, narrow, devices } = await begin(test, viewport, scheme);
			const project = await pi.project("Shop", ["Done."]);
			const session = await pi.session(project, "Add Apple Pay");
			await open(SETTINGS);
			await browser.wait(`document.querySelector("${ROW.device}") !== null`);
			await browser.wait(says("Quiet hours"));
			await narrow();
			await browser.evaluate(`document.querySelector("${ROW.quiet}").scrollIntoView({ block: "center" })`);
			await shot(`settings-${name}`);
			await device.answers("granted");
			await browser.click(ROW.device);
			await until("it is on", async () => (await devices()).length === 1);
			await browser.click(ROW.quiet);
			await browser.wait(`document.querySelector("[data-notify-time=from]") !== null`);
			await browser.evaluate(`document.querySelector("[data-notify-time=to]").scrollIntoView({ block: "center" })`);
			await narrow();
			await shot(`settings-${name}-quiet`);
			await browser.click(ROW.device);
			await until("it is off", async () => (await devices()).length === 0);

			await open(`/at/w/${session}`);
			await browser.wait(`document.querySelector("[data-message]") !== null`);
			if (viewport.phone) await browser.click("[data-coding-rail-open]");
			// By the row's own menu: once pressed, it says the other.
			// What slides in is on its way: a press on it meets nothing.
			const still = (selector: string) =>
				browser.evaluate(
					`(async () => { for (let last, same = 0; same < 6; ) { await new Promise(requestAnimationFrame); const box = document.querySelector('${selector}')?.getBoundingClientRect(); const now = box && box.x + " " + box.y; same = now !== undefined && now === last ? same + 1 : 0; last = now; } })()`,
				);
			const menu = async (entry: string) => {
				const row = `[data-coding-item="${session}"]`;
				if (viewport.phone) {
					await still(row);
					await browser.click(`${row} [data-coding-more]`);
				} else
					await browser.evaluate(
						`document.querySelector('[data-coding-row="${session}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 80, clientY: 200 }))`,
					);
				const at = `[data-coding-action="estebanforge.notify.${entry}"]`;
				await browser.settled(at);
				await still(at);
				await shot(`menu-${name}-${entry}`);
				await browser.click(at);
				await browser.wait(`document.querySelector('${at}') === null`);
			};
			await menu("mute");
			await menu("unmute");
			assert.deepEqual(browser.errors, []);
		});
});

it("says to a guest of one project that Pi can't tell them", { skip: BROWSER_SKIP, timeout: 60_000 }, async (test) => {
	const page = await openPage(
		{
			plugins: [at("../"), TEST_MODEL_PROVIDER],
			as: async (server) => {
				const project = await piOf(server, await owner(server, context), service).project("Shop", ["Done."]);
				return person(server, { name: "Kim", in: [project] }, context);
			},
			viewport: PHONES.narrow,
			colorScheme: "light",
		},
		context,
	);
	test.after(() => page.close(context));
	await page.open(SETTINGS);
	await page.browser.wait(says("Only for people with access to all of this Pi."));
	if (process.env.NOTIFY_SHOTS !== undefined) {
		await pause(700);
		await page.browser.screenshot(join(process.env.NOTIFY_SHOTS, "guest.png"));
	}
});

/** The page as a phone leaves it when the app goes to the background. */
const hidden = (visible: boolean) => `(() => {
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${visible ? '"visible"' : '"hidden"'} });
	Object.defineProperty(document, "hidden", { configurable: true, get: () => ${!visible} });
	document.hasFocus = () => ${visible};
	document.dispatchEvent(new Event("visibilitychange"));
	window.dispatchEvent(new Event(${visible ? '"focus"' : '"blur"'}));
})()`;

describe("in the Android app", { skip: BROWSER_SKIP }, () => {
	it("turns on through its bridge, and hands it what Pi tells, with no push service", async (test) => {
		const page = await openPage(
			{ plugins: [at("../"), TEST_MODEL_PROVIDER], as: owner, viewport: PHONES.narrow, colorScheme: "light" },
			context,
		);
		test.after(() => page.close(context));
		const { browser, server } = page;
		// The Android client's bridge, as MainActivity gives it, kept over the page's own navigations.
		await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `(() => {
				const read = () => JSON.parse(localStorage.getItem("test.bridge") || '{"permission":"prompt","asked":0,"shown":[],"tidied":[],"off":0}');
				const write = (now) => localStorage.setItem("test.bridge", JSON.stringify(now));
				window.PiRoamApp = {
					notifyCapable: () => true,
					notifyPermission: () => read().permission,
					requestNotifyPermission: () => {
						const now = read();
						now.asked++;
						now.permission = "granted";
						write(now);
						setTimeout(() => window.__piRoamNotifyPermission && window.__piRoamNotifyPermission(true));
					},
					notify: (title, body, tag, go, n) => {
						const now = read();
						now.shown.push({ title, body, tag, go, n });
						write(now);
						return true;
					},
					tidy: (tags, keep) => {
						const now = read();
						now.tidied.push({ tags: JSON.parse(tags), keep });
						write(now);
					},
					notifyOff: () => {
						const now = read();
						now.off++;
						write(now);
					},
				};
			})();`,
		});
		const pi = piOf(server, page.as, service);
		const project = await pi.project("Shop", ["**The cart has Apple Pay.** Try it on a phone."]);
		const session = await pi.session(project, "Add Apple Pay");
		const devices = () =>
			server.host.root(
				async (ctx) => (await (await ctx.get(Store, {})).devices.all.page({}, 10, ctx)).items,
				context,
			);
		const bridge = () =>
			browser.evaluate<{
				permission: string;
				asked: number;
				shown: { title: string; body: string; tag: string; go: string; n: number }[];
				tidied: { tags: string[]; keep: string }[];
				off: number;
			}>('JSON.parse(localStorage.getItem("test.bridge") || "{}")');

		await page.open(SETTINGS);
		await browser.wait(`document.querySelector(${JSON.stringify(ROW.device)}) !== null`);
		await browser.wait(says("Quiet hours"));
		await browser.click(ROW.device);
		await until("it is on", async () => (await devices()).length === 1);
		assert.equal((await devices())[0]?.endpoint, "native");
		await until("the greeting shows", async () => (await bridge()).shown.some(({ tag }) => tag === "works"));
		assert.equal((await bridge()).asked, 1);
		const greeting = (await bridge()).shown.find(({ tag }) => tag === "works");
		assert.deepEqual(
			{ ...greeting, n: 0 },
			{
				n: 0,
				title: "Notifications work",
				body: "Press one to open it in Pi.",
				tag: "works",
				go: "/",
			},
		);

		// Away, and a session answers: the note comes through the bridge.
		await page.open(`/at/w/${session}`);
		await browser.wait(`document.querySelector("[data-message]") !== null`);
		await browser.evaluate(hidden(false));
		await pi.ask(session, "Add Apple Pay");
		await until("it shows", async () => (await bridge()).shown.some(({ tag }) => tag === session));
		const note = (await bridge()).shown.find(({ tag }) => tag === session);
		assert.deepEqual(
			{ ...note, n: 0 },
			{ n: 0, title: "Add Apple Pay", body: "The cart has Apple Pay.", tag: session, go: `/at/w/${session}` },
		);
		await browser.evaluate(hidden(true));

		// Turned off in Preferences: the app's notifications go, and Pi forgets the device.
		await page.open(SETTINGS);
		await browser.wait(`document.querySelector(${JSON.stringify(ROW.device)}) !== null`);
		await browser.wait(says("Quiet hours"));
		await browser.click(ROW.device);
		await until("it is off", async () => (await devices()).length === 0);
		assert.ok((await bridge()).off >= 1);
		assert.ok((await bridge()).tidied.length > 0, "the page tidies what may no longer show");
		assert.deepEqual(browser.errors, []);
	});
});
