// What this plugin's own service worker does: it shows what comes, takes away what is out of date, and brings a press to
// its place. It has a scope of its own under the plugin's address, so Pi's worker (`/sw.js`) keeps every page, cache and
// update to itself.
import { notifyPlugin } from "./plugin.ts";

/** The worker's file, the folder it is for, and the picture for a phone's status bar. */
export const SERVICE = notifyPlugin.route("service.js");
export const SCOPE = SERVICE.slice(0, SERVICE.lastIndexOf("/") + 1);
export const BADGE = notifyPlugin.route("badge.png");
/** Where a press leaves its place for the page it brings up, and what it says to a page that is there. */
export const KEPT = "estebanforge.notify";
export const PRESSED = notifyPlugin.route("pressed");
/**
 * The tag of the first notification, which a device's Turn on is answered with (`device.server.ts`): the page, which may be
 * in front when it comes, leaves it there (`here.tsx`).
 */
export const GREETING = "works";

/** The file as the browser gets it: it runs outside of any page, so it takes nothing from here but these names. */
export const SERVICE_SOURCE = `// Pi's notifications (estebanforge.notify). Pi's own worker is /sw.js.
self.addEventListener("install", () => self.skipWaiting());

const ours = () => self.registration.getNotifications();

self.addEventListener("push", (event) => event.waitUntil((async () => {
	const { n, out, note } = event.data.json();
	const before = await ours();
	// One that came later than this has said more already.
	const newer = note && before.some((one) => one.tag === note.tag && (one.data?.n ?? 0) > n);
	if (note && !newer)
		await self.registration.showNotification(note.title, {
			body: note.body,
			tag: note.tag,
			renotify: true,
			icon: "/icons/icon-192.png",
			badge: ${JSON.stringify(BADGE)},
			timestamp: n,
			data: { n, go: note.go },
		});
	for (const one of before)
		if (!out.includes(one.tag) && one.tag !== note?.tag && (one.data?.n ?? 0) < n) one.close();
})()));

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const go = event.notification.data?.go ?? "/";
	event.waitUntil((async () => {
		// Kept for the page: one that slept on a phone hears nothing said to it before it is in front.
		const kept = await caches.open(${JSON.stringify(KEPT)});
		await kept.put(${JSON.stringify(PRESSED)}, new Response(JSON.stringify({ go, at: Date.now() })));
		const pages = (await self.clients.matchAll({ type: "window", includeUncontrolled: true }))
			.filter(({ url }) => !new URL(url).pathname.startsWith("/x/"))
			.sort((a, b) => Number(b.focused) - Number(a.focused) || Number(b.visibilityState === "visible") - Number(a.visibilityState === "visible"));
		const [page] = pages;
		if (page) {
			const taken = new Promise((resolve) => {
				const { port1, port2 } = new MessageChannel();
				port1.onmessage = () => resolve(true);
				page.postMessage({ kind: ${JSON.stringify(PRESSED)} }, [port2]);
				setTimeout(resolve, 2000, false);
			});
			const front = await page.focus().then(() => true, () => false);
			if ((await taken) && front) return;
		}
		await self.clients.openWindow(go);
	})());
});
`;
