// Notify on the server: this Pi's key, the devices, and one watcher for each person who has one on.
import {
	BACKGROUND_CONTEXT,
	contribute,
	defineFacet,
	type PersonId,
	type PiRoamPrincipal,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	Http,
	type HttpResponse,
	PageHeadScripts,
	ServerRuntime,
	serveMarks,
	serveSelections,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { BADGE_PNG } from "./badge.ts";
import { Choices, Device, Front, KeysKind, LatelySessions, Muted, MutedPlaces } from "./contract.ts";
import { Delivery } from "./deliver.ts";
import { serveDevices } from "./device.server.ts";
import { KeyKeeper, serveKeys } from "./keys.ts";
import { notifyPlugin } from "./plugin.ts";
import { BADGE, SERVICE, SERVICE_SOURCE } from "./service.ts";
import { SIGN_IN_HERE } from "./sign-in-here.ts";
import { SpeaksTo } from "./speaks-to.ts";
import { type DeviceRow, Store, serveStore } from "./store.ts";
import { Watcher } from "./watch.ts";

export default defineFacet((host, self) => {
	let delivery: Delivery | undefined;
	host.serve(SpeaksTo, { compose: (table) => table.flatMap(({ value }) => value) });
	serveStore(host);
	serveKeys(host);
	serveDevices(host, () => delivery);
	serveMarks(host, [Muted]);
	serveSelections(host, [LatelySessions, MutedPlaces]);
	thingServer(host, KeysKind, { implement: () => ({}) });
	self.contribute(Preferences, [Choices]);
	self.contribute(PageHeadScripts, { source: SIGN_IN_HERE, when: "signedOut" });
	self.contribute(Http, {
		// Both are the same for everyone; a browser fetches them on its own, without the page's sign-in.
		routes: {
			[`GET ${SERVICE}`]: {
				public: true,
				handler: async () => file(Buffer.from(SERVICE_SOURCE), "text/javascript; charset=utf-8", "no-cache"),
			},
			[`GET ${BADGE}`]: {
				public: true,
				handler: async () => file(Buffer.from(BADGE_PNG, "base64"), "image/png", "public, max-age=86400"),
			},
		},
	});

	const fronts = host.references(Front);
	const pages = host.references(Device);
	contribute(host, notifyPlugin.id("watch"), (self) => {
		const store = self.get(Store, {});
		const keys = self.get(KeyKeeper, {});
		const signIns = self.get(SignIns, {});
		const runtime = self.registry(ServerRuntime);
		const speaking = self.registry(SpeaksTo);
		const watchers = new Map<PersonId, { readonly watcher: Watcher; readonly stop: AbortController }>();
		let devices: readonly DeviceRow[] = [];
		const ended = new AbortController();
		const sender = new Delivery({
			store,
			keys,
			signIns,
			open: () => new Set(pages.value.map(({ params }) => params.device)),
			signal: ended.signal,
		});
		const front = (person: PersonId): ReadonlySet<string> =>
			new Set(
				fronts.value.filter(({ principal }) => isPerson(principal, person)).map(({ params }) => params.workspace),
			);
		const speaks = (person: PersonId, session: string) =>
			speaking.value.some((one) => one.person === person && (one.session as string) === session);
		const zone = (person: PersonId): string =>
			devices.filter((one) => one.person === person).sort((a, b) => b.seenAt - a.seenAt)[0]?.zone ?? "UTC";
		/** One watcher for each person with a device, for as long as they have one. */
		const settle = () => {
			if (ended.signal.aborted) return;
			const people = new Set(devices.map(({ person }) => person));
			for (const [person, { stop }] of watchers)
				if (!people.has(person)) {
					stop.abort();
					watchers.delete(person);
				}
			for (const person of people) {
				if (watchers.has(person)) continue;
				const stop = new AbortController();
				const { host: server } = runtime.value;
				const beside = { host: server, store, delivery: sender, front, speaks, zone };
				const watcher = new Watcher(person, beside, AbortSignal.any([stop.signal, ended.signal]));
				watchers.set(person, { watcher, stop });
				void watcher.run(BACKGROUND_CONTEXT);
			}
		};
		const all = self.liveQuery(store.devices.all, {}, { first: 1_000 });
		self.on(all, ({ value }) => {
			devices = value.rows;
			settle();
			for (const { watcher } of watchers.values()) watcher.changed();
		});
		self.on(fronts, () => {
			for (const { watcher } of watchers.values()) watcher.changed();
		});
		self.open(
			async (ctx) => {
				delivery = sender;
				devices = (await store.devices.all.page({}, 1_000, withAbortSignal(ended.signal, ctx))).items;
				settle();
			},
			() => {
				if (delivery === sender) delivery = undefined;
				ended.abort();
			},
		);
	});
});

const isPerson = (principal: PiRoamPrincipal | undefined, person: PersonId): boolean =>
	principal?.kind === "person" && principal.person === person;

/** A file of the plugin's own. Saved, not shown: what Pi shows inline is shut in a sandbox, where no worker runs. */
const file = (bytes: Buffer, mime: string, keeps: string): HttpResponse => ({
	kind: "bytes",
	mime,
	size: bytes.length,
	read: async (offset, length) => bytes.subarray(offset, offset + length),
	headers: { "Cache-Control": keeps },
});
