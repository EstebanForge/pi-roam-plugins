// This browser: whether it can show notifications, and turning them on in it. Browser only.
import { KEPT, PRESSED, SCOPE, SERVICE } from "./service.ts";

/** `add`: an iPhone or iPad, which lets only an app on the Home Screen do it. */
export type Able = "yes" | "add" | "no";

export const isApple = (): boolean =>
	/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const isApp = (): boolean =>
	(navigator as { readonly standalone?: boolean }).standalone === true ||
	matchMedia("(display-mode: standalone)").matches;

const isSafari = (): boolean => /Safari\//.test(navigator.userAgent);

/** The Pi Roam mobile clients' bridge, as their webviews give it (`PiRoamApp` in Android). */
type Host = {
	readonly notifyCapable?: () => boolean;
	readonly notifyPermission?: () => string;
	readonly requestNotifyPermission?: () => void;
	readonly notify?: (title: string, body: string, tag: string, go: string, n: number) => boolean;
	readonly tidy?: (tags: string, keep: string) => void;
	readonly notifyOff?: () => void;
};
const host = () => (globalThis as { readonly PiRoamApp?: Host }).PiRoamApp;

/** In an app that shows the notifications itself, as the Android client does. */
export const isNative = (): boolean => host()?.notifyCapable?.() === true;
/** In the iPhone client's webview, which has no notifications of its own. */
export const isIosApp = (): boolean => isApple() && !isApp() && !isSafari();
/** In an Android webview that gives no notifications: an older client, or another app's. */
export const isAndroidWebView = (): boolean => /; wv\)/.test(navigator.userAgent);

export function able(): Able {
	if (isNative()) return "yes";
	if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "yes";
	// An iPhone allows them only from an app on the Home Screen, and only Safari can add one.
	return isApple() && !isApp() && isSafari() ? "add" : "no";
}

/** Whether the person or the browser said no: only its own settings change that. */
export const isBlocked = (): boolean =>
	able() === "yes" && (isNative() ? host()?.notifyPermission?.() === "denied" : Notification.permission === "denied");
export const isAllowed = (): boolean =>
	able() === "yes" &&
	(isNative() ? host()?.notifyPermission?.() === "granted" : Notification.permission === "granted");

/** An answer from an app that never comes: no one is left waiting for it. */
const PERMISSION_WAITS = 60_000;
let asking: Promise<"granted" | "denied" | "default"> | undefined;

/**
 * Asks this browser or app for leave to show them, only ever by the person's own press. An app answers through
 * `window.__piRoamNotifyPermission(granted)`, as Android's permission dialog does.
 */
export function askPermission(): Promise<"granted" | "denied" | "default"> {
	if (isNative()) {
		const now = host()?.notifyPermission?.() ?? "denied";
		if (now !== "prompt") return Promise.resolve(now === "granted" ? "granted" : "denied");
		if (asking !== undefined) return asking;
		asking = new Promise((resolve) => {
			const at = globalThis as { __piRoamNotifyPermission?: (granted: boolean) => void };
			const done = (state: "granted" | "denied") => {
				clearTimeout(timer);
				delete at.__piRoamNotifyPermission;
				asking = undefined;
				resolve(state);
			};
			const timer = setTimeout(() => done("denied"), PERMISSION_WAITS);
			at.__piRoamNotifyPermission = (granted: boolean) => done(granted ? "granted" : "denied");
			host()?.requestNotifyPermission?.();
		});
		return asking;
	}
	return isAllowed() ? Promise.resolve("granted") : Notification.requestPermission();
}

/** Takes the app's own notifications away. */
export function notifyOff(): void {
	host()?.notifyOff?.();
}

/** Shows `note` in the app's own notifications; `false` where the app won't. */
export function showNative(note: {
	readonly n: number;
	readonly tag: string;
	readonly title: string;
	readonly body: string;
	readonly go: string;
}): boolean {
	return host()?.notify?.(note.title, note.body, note.tag, note.go, note.n) === true;
}

/** This browser's own name for itself, kept in it. */
export function deviceId(): string {
	const at = "estebanforge.notify.device";
	const kept = localStorage.getItem(at);
	if (kept !== null) return kept;
	const made = [...crypto.getRandomValues(new Uint8Array(16))]
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
	localStorage.setItem(at, made);
	return made;
}

export const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const registration = () => navigator.serviceWorker.getRegistration(SCOPE);

/** Our worker, once it runs. */
async function running(): Promise<ServiceWorkerRegistration> {
	const found = await navigator.serviceWorker.register(SERVICE, { scope: SCOPE });
	if (found.active) return found;
	const worker = found.installing ?? found.waiting;
	if (!worker) return found;
	await new Promise<void>((resolve, reject) => {
		const look = () => {
			if (worker.state === "activated") resolve();
			else if (worker.state === "redundant") reject(new Error("the service worker didn't start"));
		};
		worker.addEventListener("statechange", look);
		look();
	});
	return found;
}

export type Subscription = { readonly endpoint: string; readonly p256dh: string; readonly auth: string };

/** Subscribes this browser with `key`, or finds that it is. It must be allowed already. */
export async function subscribe(key: string): Promise<Subscription> {
	const { pushManager } = await running();
	const before = await pushManager.getSubscription();
	if (before !== null && keyOf(before) !== key) await before.unsubscribe();
	const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
	const { endpoint, keys } = subscription.toJSON();
	if (endpoint === undefined || keys?.p256dh === undefined || keys.auth === undefined)
		throw new Error("the browser gave no address");
	return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

const keyOf = ({ options }: PushSubscription): string | undefined => {
	const key = options.applicationServerKey;
	if (key === null) return undefined;
	const text = btoa(String.fromCharCode(...new Uint8Array(key)));
	return text.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export async function unsubscribe(): Promise<void> {
	if (able() !== "yes") return;
	if (isNative()) {
		notifyOff();
		return;
	}
	const found = await registration();
	await (await found?.pushManager.getSubscription())?.unsubscribe();
	for (const one of (await found?.getNotifications()) ?? []) one.close();
}

/** Takes away the notifications that are not in `out` any more, but for the one named `keep`. */
export async function tidy(out: readonly string[], keep: string): Promise<void> {
	if (able() !== "yes") return;
	if (isNative()) {
		host()?.tidy?.(JSON.stringify(out), keep);
		return;
	}
	for (const one of (await (await registration())?.getNotifications()) ?? [])
		if (one.tag !== keep && !out.includes(one.tag)) one.close();
}

/** Longer ago, a press led somewhere else already. */
const PRESS_LASTS = 60_000;

/** Where a press on a notification leads, once: asked as the page comes to the front, and when the worker says so. */
export async function takePressed(): Promise<string | undefined> {
	if (!("caches" in window) || able() !== "yes") return undefined;
	if (!(await caches.has(KEPT))) return undefined;
	const kept = await caches.open(KEPT);
	const found = await kept.match(PRESSED);
	if (found === undefined || !(await kept.delete(PRESSED))) return undefined;
	const { go, at } = (await found.json()) as { readonly go: string; readonly at: number };
	return Date.now() - at < PRESS_LASTS && go.startsWith("/") && !go.startsWith("//") ? go : undefined;
}

/** Calls `then` whenever there may be a press to follow. */
export function onPressed(then: () => void): () => void {
	const hears = (event: MessageEvent) => {
		if ((event.data as { readonly kind?: unknown } | null)?.kind !== PRESSED) return;
		event.ports[0]?.postMessage(true);
		then();
	};
	const shown = () => {
		if (document.visibilityState === "visible") then();
	};
	const worker = able() === "yes" ? navigator.serviceWorker : undefined;
	worker?.addEventListener("message", hears);
	// What was said before anyone listened comes now.
	worker?.startMessages();
	document.addEventListener("visibilitychange", shown);
	window.addEventListener("focus", then);
	shown();
	return () => {
		worker?.removeEventListener("message", hears);
		document.removeEventListener("visibilitychange", shown);
		window.removeEventListener("focus", then);
	};
}
