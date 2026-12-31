// What was copied and not yet pasted, for Paste, the first pill (`pills.tsx`). The Android app says it (`PiRoamApp` in
// `apps/android`), without reading it until it is pasted; a browser reads it once allowed to, which it is asked the first
// time something is pasted on the page by hand. Safari asks at every read, so there nothing is looked at.

/** The Android app's: `clip` names what is copied ("image:1767100000000") or nothing; `paste` gives it, as `Pasted`. */
interface App {
	clip?(): string;
	paste?(): string;
}
interface Pasted {
	text?: string;
	files?: { name: string; mime: string; data: string }[];
}

const app = () => (globalThis as { PiRoamApp?: App }).PiRoamApp;
const hasApp = () => typeof app()?.clip === "function";
/** What was pasted last, so a copy is offered once; kept over a reload. */
const USED = "replies-pasted";

let seen = "";
const listeners = new Set<() => void>();
const tell = (now: string) => {
	if (now === seen) return;
	seen = now;
	for (const each of listeners) each();
};
const used = () => localStorage.getItem(USED) ?? "";

/** A short digest of what is copied, so the clipboard's words never sit in this browser's storage. */
function digest(text: string): string {
	let [a, b] = [0x811c9dc5, 0x01000193];
	for (let at = 0; at < text.length; at++) {
		const unit = text.charCodeAt(at);
		a = Math.imul(a ^ unit, 0x01000193);
		b = Math.imul(b ^ unit, 0x5bd1e995);
	}
	return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

/** The browser's leave to read the clipboard, as it stands. Safari knows none, and never gets one. */
async function allowed(): Promise<PermissionState | undefined> {
	try {
		return (await navigator.permissions.query({ name: "clipboard-read" as PermissionName })).state;
	} catch {
		return undefined;
	}
}

/** One name for what is copied now, the same while it stays: the app's stamp, or its own kinds and size in a browser. */
async function look(): Promise<string> {
	if (hasApp()) return app()?.clip?.() ?? "";
	if ((await allowed()) !== "granted") return "";
	try {
		const items = await navigator.clipboard.read();
		const names = await Promise.all(
			items.map(async (item) => {
				const type =
					item.types.find((each) => !each.startsWith("text/")) ?? item.types.find((each) => each === "text/plain");
				if (type === undefined) return "";
				const blob = await item.getType(type);
				return type === "text/plain" ? `text:${(await blob.text()).slice(0, 500)}` : `${type}:${blob.size}`;
			}),
		);
		return names.join("|");
	} catch {
		return "";
	}
}

let looking = 0;
export async function check(): Promise<void> {
	const mine = ++looking;
	const now = await look();
	if (mine === looking) tell(now === "" || digest(now) === used() ? "" : now);
}

const watch = () => {
	const visible = () => document.visibilityState === "visible" && check();
	addEventListener("focus", check);
	// A paste by hand: what it pasted is done with, and a browser that may still ask is asked now, while it means something.
	const byHand = (event: Event) => event.isTrusted && pastedByHand();
	document.addEventListener("paste", byHand);
	// Copied on the page itself, which is in the clipboard once the event is over.
	const copiedHere = () => setTimeout(check);
	document.addEventListener("copy", copiedHere);
	document.addEventListener("cut", copiedHere);
	// The app tells when its window has the focus again, or something new was copied while it had.
	addEventListener("piroamclipboard", check);
	document.addEventListener("visibilitychange", visible);
	return () => {
		removeEventListener("focus", check);
		document.removeEventListener("paste", byHand);
		document.removeEventListener("copy", copiedHere);
		document.removeEventListener("cut", copiedHere);
		removeEventListener("piroamclipboard", check);
		document.removeEventListener("visibilitychange", visible);
	};
};
let unwatch: (() => void) | undefined;

/** For `useSyncExternalStore`: whether something new is copied. */
export function subscribe(changed: () => void): () => void {
	listeners.add(changed);
	if (listeners.size === 1) {
		unwatch = watch();
		check();
	}
	return () => {
		listeners.delete(changed);
		if (listeners.size === 0) unwatch?.();
	};
}
export const copied = () => seen !== "";

/** What is copied now, offered no more. */
async function done(): Promise<void> {
	localStorage.setItem(USED, digest(seen || (await look())));
	tell("");
}

/** What is copied, as a paste carries it. */
async function take(): Promise<DataTransfer | undefined> {
	const data = new DataTransfer();
	if (hasApp()) {
		const pasted = JSON.parse(app()?.paste?.() || "{}") as Pasted;
		if (pasted.text) data.setData("text/plain", pasted.text);
		for (const file of pasted.files ?? []) {
			const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
			data.items.add(new File([bytes], file.name, { type: file.mime }));
		}
	} else {
		for (const item of await navigator.clipboard.read()) {
			const type = item.types.find((each) => !each.startsWith("text/"));
			if (type !== undefined) {
				const blob = await item.getType(type);
				data.items.add(new File([blob], `Pasted.${type.split("/")[1] ?? "bin"}`, { type }));
			} else if (item.types.includes("text/plain")) {
				data.setData("text/plain", await (await item.getType("text/plain")).text());
			}
		}
	}
	return data.items.length > 0 ? data : undefined;
}

/** Pastes what is copied into `field`, which has the cursor, as a paste by hand would (its event is no trusted one). */
export async function pasteInto(field: HTMLElement): Promise<void> {
	const data = await take().catch(() => undefined);
	// Nothing to paste (the read failed or was refused): Paste stays offered.
	if (data === undefined) return;
	field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	await done();
}

async function pastedByHand(): Promise<void> {
	if (!hasApp() && (await allowed()) === "prompt") await navigator.clipboard.read().catch(() => undefined);
	await done();
}
