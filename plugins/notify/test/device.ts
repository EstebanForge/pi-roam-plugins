// The parts of a phone around its browser: whether the person allows notifications, its push service, its lock screen, a
// press on what shows there, and the person leaving Pi and coming back. A browser without a window has none of these, so
// they are stood in for at the browser's own calls; the page, the service worker and what is between them are real.
import type { Browser } from "@earendil-works/pi-roam/v1/testing";
import { SCOPE, SERVICE } from "../service.ts";
import { devtools } from "./devtools.ts";
import { browserKeys, decrypted, type receiver } from "./receiver.ts";

export type Shown = { readonly title: string; readonly body: string; readonly tag: string };

/** What shows, kept where the page and the service worker both see it. */
const LOCK_SCREEN = `
	{
		const open = () => caches.open("test.shown");
		const at = (tag) => "/shown/" + encodeURIComponent(tag);
		ServiceWorkerRegistration.prototype.showNotification = async (title, options) => {
			if (options.renotify && !options.tag) throw new TypeError("renotify needs a tag");
			await (await open()).put(at(options.tag), new Response(JSON.stringify({ title, ...options })));
		};
		ServiceWorkerRegistration.prototype.getNotifications = async ({ tag } = {}) => {
			const kept = await open();
			const all = await Promise.all((await kept.keys()).map(async (one) => (await kept.match(one))?.json()));
			return all
				.filter((one) => one && (tag === undefined || one.tag === tag))
				.map((one) => ({ ...one, close: () => void kept.delete(at(one.tag)) }));
		};
	}`;

/** The browser's word on notifications, and the address its push service gives it. */
const browserSide = (endpoint: string, { p256dh, auth }: { p256dh: string; auth: string }) => `
	(() => {
		const said = () => sessionStorage.getItem("test.permission") ?? "default";
		Object.defineProperty(Notification, "permission", { get: said });
		Notification.requestPermission = async () => {
			sessionStorage.setItem("test.asked", String(Number(sessionStorage.getItem("test.asked") ?? 0) + 1));
			const answer = sessionStorage.getItem("test.answer") ?? "default";
			sessionStorage.setItem("test.permission", answer);
			return answer;
		};
		const of = (key) => ({
			endpoint: ${JSON.stringify(endpoint)},
			options: { applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer },
			toJSON: () => ({ endpoint: ${JSON.stringify(endpoint)}, keys: ${JSON.stringify({ p256dh, auth })} }),
			unsubscribe: async () => { sessionStorage.removeItem("test.subscribed"); return true; },
		});
		PushManager.prototype.getSubscription = async () => {
			const on = sessionStorage.getItem("test.subscribed");
			return on === null ? null : of(on);
		};
		PushManager.prototype.subscribe = async ({ applicationServerKey, userVisibleOnly }) => {
			if (said() !== "granted" || !userVisibleOnly) throw new DOMException("not allowed", "NotAllowedError");
			sessionStorage.setItem("test.subscribed", applicationServerKey);
			return of(applicationServerKey);
		};
		${LOCK_SCREEN}
	})();`;

/** Safari on an iPhone: nothing to notify with in a page of its own, all of it in an app on the Home Screen. */
const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const SAFARI = `
	if (localStorage.getItem("test.app") === null) {
		delete window.PushManager;
		delete window.Notification;
	} else Object.defineProperty(navigator, "standalone", { get: () => true });
	navigator.clipboard.write = async ([item]) => {
		window.copied = await (await item.getType("text/plain")).text();
	};`;

export async function deviceOn(
	browser: Browser,
	origin: string,
	service: Awaited<ReturnType<typeof receiver>>,
	phone?: "safari",
) {
	const keys = browserKeys();
	const path = `/${crypto.randomUUID()}`;
	const source = browserSide(`${service.origin}${path}`, keys.address);
	await browser.call("Page.addScriptToEvaluateOnNewDocument", { source });
	if (phone === "safari") {
		await browser.call("Emulation.setUserAgentOverride", { userAgent: IPHONE, platform: "iPhone" });
		await browser.call("Page.addScriptToEvaluateOnNewDocument", { source: SAFARI });
	}
	const tools = await devtools();
	const page = await tools.attach((one) => one.type === "page" && one.browserContextId === browser.context);
	let registration: string | undefined;
	tools.on(({ method, params }) => {
		if (method !== "ServiceWorker.workerRegistrationUpdated") return;
		for (const one of params?.registrations as { registrationId: string; scopeURL: string; isDeleted: boolean }[])
			if (one.scopeURL === `${origin}${SCOPE}` && !one.isDeleted) registration = one.registrationId;
	});
	await tools.call("ServiceWorker.enable", {}, page);
	/** The worker, running, with a lock screen: it may have slept since. */
	const awake = async () => {
		await tools.call("ServiceWorker.startWorker", { scopeURL: `${origin}${SCOPE}` }, page);
		const worker = await tools.attach(
			(one) =>
				one.type === "service_worker" &&
				one.url === `${origin}${SERVICE}` &&
				one.browserContextId === browser.context,
		);
		await tools.call("Runtime.evaluate", { expression: LOCK_SCREEN }, worker);
		return worker;
	};
	/** Brings what came on to the service worker, as the browser does. */
	let brought = 0;
	let busy = false;
	const bring = async () => {
		if (busy || registration === undefined) return;
		busy = true;
		try {
			for (const { body } of service.came.filter((one) => one.path === path).slice(brought)) {
				brought++;
				await awake();
				const said = { origin, registrationId: registration, data: decrypted(body, keys) };
				await tools.call("ServiceWorker.deliverPushMessage", said, page);
			}
		} finally {
			busy = false;
		}
	};
	const timer = setInterval(() => void bring().catch(() => undefined), 100);
	const seen = (visible: boolean) => `(() => {
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${visible ? '"visible"' : '"hidden"'} });
		Object.defineProperty(document, "hidden", { configurable: true, get: () => ${!visible} });
		document.hasFocus = () => ${visible};
		document.dispatchEvent(new Event("visibilitychange"));
		window.dispatchEvent(new Event(${visible ? '"focus"' : '"blur"'}));
	})()`;
	return {
		path,
		/** What the person answers when the browser asks. */
		answers: (answer: "granted" | "denied") =>
			browser.evaluate(`sessionStorage.setItem("test.answer", ${JSON.stringify(answer)})`),
		/** How often the browser asked. */
		asked: () => browser.evaluate<number>(`Number(sessionStorage.getItem("test.asked") ?? 0)`),
		/** The same phone's app on the Home Screen, which shares nothing with Safari. */
		toHomeScreen: () =>
			browser.evaluate(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem("test.app", "")`),
		leave: () => browser.evaluate(seen(false)),
		comeBack: () => browser.evaluate(seen(true)),
		/** Everything that came was brought and shown or taken away. */
		shown: async (): Promise<Shown[]> => {
			const all = await browser.evaluate<Shown[]>(
				`(async () => { ${LOCK_SCREEN} return (await ServiceWorkerRegistration.prototype.getNotifications()).map(({ title, body, tag }) => ({ title, body, tag })); })()`,
			);
			return all;
		},
		/** A finger on the notification named `tag`. */
		press: async (tag: string) => {
			const worker = await awake();
			const expression = `registration.getNotifications({ tag: ${JSON.stringify(tag)} }).then(([notification]) => {
				const event = new ExtendableEvent("notificationclick");
				// Only the browser's own events keep a worker awake.
				Object.defineProperties(event, { notification: { value: notification }, waitUntil: { value: (work) => void work.catch(() => undefined) } });
				self.dispatchEvent(event);
			})`;
			await tools.call("Runtime.evaluate", { expression, awaitPromise: true, userGesture: true }, worker);
		},
		close: () => {
			clearInterval(timer);
			tools.close();
		},
	};
}
