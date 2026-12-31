// What a page does for its life: says what is in front of the person, keeps this browser subscribed, takes away what they
// have seen, follows a press on a notification, and finishes what was begun in Safari once Pi is on a Home Screen.
import { MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useAction, useHeld, useMe, usePageView } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useEffectEvent, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { able, deviceId, isAllowed, isNative, notifyOff, onPressed, showNative, takePressed, tidy } from "./browser.ts";
import { Device, Front } from "./contract.ts";
import { keepMarks } from "./mute.tsx";
import { GREETING } from "./service.ts";
import { Welcome } from "./steps.tsx";
import { CAME, LEFT } from "./storage.ts";
import { putOn, rememberedOn, rememberOn, useDevice } from "./turned.ts";

const NO_READ = [] as const;
const OUT = ["out"] as const;
const inFront = () => document.visibilityState === "visible" && document.hasFocus();
const subscribe = (tell: () => void) => {
	document.addEventListener("visibilitychange", tell);
	window.addEventListener("focus", tell);
	window.addEventListener("blur", tell);
	return () => {
		document.removeEventListener("visibilitychange", tell);
		window.removeEventListener("focus", tell);
		window.removeEventListener("blur", tell);
	};
};

/** The session or place the page shows. */
export const placeOf = (page: ReturnType<typeof usePageView>): WorkspaceId | undefined =>
	page.kind === "app" || page.kind === "target" ? page.path.at(-1)?.workspace : undefined;

export function Here() {
	const place = placeOf(usePageView());
	const front = useSyncExternalStore(subscribe, inFront);
	useHeld(Front, front && place !== undefined ? { workspace: place } : undefined, NO_READ);
	const marks = useHeld(MyMarks, {}, NO_READ);
	const set = marks.kind === "ready" ? marks.held.plain.set : undefined;
	useLayoutEffect(() => keepMarks(set), [set]);
	return (
		<>
			<FollowsPress />
			<RemembersLeaving />
			{able() === "yes" ? <KeepsOn /> : null}
			{able() === "yes" ? <Tidies /> : null}
			{isNative() ? <Wakes /> : null}
			<Arrived />
		</>
	);
}

/** A press on a notification leads to its place, in the page that is there already. */
function FollowsPress() {
	useEffect(
		() =>
			onPressed(async () => {
				const go = await takePressed();
				if (go === undefined || go === location.pathname + location.search) return;
				// As a link of the page's own: Pi follows it without loading anew.
				const link = document.createElement("a");
				link.href = go;
				document.body.append(link);
				link.click();
				link.remove();
			}),
		[],
	);
	return null;
}

/** When the person last left, so that the offer comes only after something came while they were away. */
function RemembersLeaving() {
	useEffect(() => {
		const left = () => {
			if (document.visibilityState === "hidden") localStorage.setItem(LEFT, String(Date.now()));
		};
		document.addEventListener("visibilitychange", left);
		return () => document.removeEventListener("visibilitychange", left);
	}, []);
	return null;
}

/** Once a page: the browser may have given itself another address, or Pi has another key. */
function KeepsOn() {
	const held = useDevice(["on", "key"]);
	const me = useMe();
	const action = useAction(held);
	const [looked, setLooked] = useState(false);
	const person = me?.kind === "person" ? me.person : undefined;
	const ready = held !== undefined && (isNative() || held.data.key !== "") && person !== undefined;
	const look = useEffectEvent(async () => {
		if (held === undefined || rememberedOn() !== person) return;
		if (isAllowed()) await action.overlap((ctx) => putOn(held, false, ctx, held.data.key));
		else {
			// The person took it back in the browser's own settings.
			rememberOn(null);
			await action.overlap(async (ctx) => void (await held.plain.turnOff({}, ctx)));
		}
	});
	useEffect(() => {
		if (!ready || looked) return;
		setLooked(true);
		void look();
	}, [ready, looked]);
	return null;
}

function Tidies() {
	const [device] = useState(deviceId);
	const hold = useHeld(Device, { device }, OUT);
	const out = hold.kind === "ready" ? hold.held.data.out : undefined;
	useEffect(() => {
		if (out === undefined) return;
		const now = () => void tidy(out, GREETING).catch(() => undefined);
		now();
		document.addEventListener("visibilitychange", now);
		return () => document.removeEventListener("visibilitychange", now);
	}, [out]);
	return null;
}

/** Shows what Pi tells an app that has no push service of its own: it hears it live here and hands it over. */
function Wakes() {
	const [device] = useState(deviceId);
	const hold = useHeld(Device, { device }, ["notes", "out", "on"] as const);
	const notes = hold.kind === "ready" ? hold.held.data.notes : undefined;
	const out = hold.kind === "ready" ? hold.held.data.out : undefined;
	const on = hold.kind === "ready" ? hold.held.data.on : undefined;
	const at = `estebanforge.notify.shown.${device}`;
	useEffect(() => {
		if (notes === undefined || out === undefined || !isNative()) return;
		let last = Number(localStorage.getItem(at) ?? 0);
		for (const note of [...notes].sort((a, b) => a.n - b.n)) {
			// Read elsewhere meanwhile: it doesn't come back.
			if (note.tag !== GREETING && !out.includes(note.tag)) continue;
			if (note.n <= last) continue;
			last = note.n;
			if (showNative(note)) localStorage.setItem(at, String(last));
		}
	}, [notes, out, at]);
	// Turned off, or gone from Pi: nothing of the app's stays on the phone.
	useEffect(() => {
		if (!isNative() || on !== false) return;
		localStorage.removeItem(at);
		notifyOff();
	}, [on, at]);
	return null;
}

/** The first page of Pi on a Home Screen, for whoever came to be notified. */
function Arrived() {
	const [came, setCame] = useState(() => localStorage.getItem(CAME) !== null);
	if (!came || able() !== "yes" || isAllowed()) return null;
	return (
		<Welcome
			onClose={() => {
				localStorage.removeItem(CAME);
				setCame(false);
			}}
		/>
	);
}
