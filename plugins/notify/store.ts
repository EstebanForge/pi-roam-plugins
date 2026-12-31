// The devices that are told, what is known to have been told, and which secret holds this Pi's key. Server code of this
// plugin only: it checks no caller.
import {
	arr,
	bool,
	eq,
	type FacetHost,
	int,
	method,
	nullable,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SignInId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { notifyPlugin } from "./plugin.ts";

/** The endpoint a device has when its app shows the notifications itself, with no push service behind it. */
export const NATIVE = "native";

const DEVICE = {
	person: PersonId,
	device: str(),
	/** It hears of nothing any more once this sign-in has ended. */
	signIn: SignInId,
	endpoint: str(),
	p256dh: str(),
	auth: str(),
	/** The key it subscribed with: this Pi's own then. */
	key: str(),
	/** Pi's address there. */
	origin: str(),
	/** The time zone it is in. */
	zone: str(),
	seenAt: int(),
};
export const DeviceRow = obj(DEVICE);
export type DeviceRow = Static<typeof DeviceRow>;
const Devices = notifyPlugin.table("devices", { version: 1, columns: DEVICE, key: ["person", "device"] });

/** What the page of an app with no push service of its own is told to show, and hands to its app. */
const LIVE = { person: PersonId, device: str(), n: int(), tag: str(), title: str(), body: str(), go: str() };
export const NoteRow = obj(LIVE);
export type NoteRow = Static<typeof NoteRow>;
const Live = notifyPlugin.table("live", { version: 1, columns: LIVE, key: ["person", "device", "tag"] });

const TOLD = {
	key: str(),
	place: str(),
	stamp: int(),
	title: str(),
	go: str(),
	tag: str(),
	at: int(),
};
const ToldRow = obj({ ...TOLD, kind: oneOf("needs", "failed", "done", "none"), out: bool() });
type ToldRow = Static<typeof ToldRow>;
const Telling = notifyPlugin.table("told", {
	version: 1,
	columns: { person: PersonId, ...TOLD, kind: str(), out: int() },
	key: ["person", "key"],
});

/**
 * The row that says when the person's first device was turned on: what was there before is no news. Its `place` says so
 * once that was looked at.
 */
export const BEGUN = "";
export const LOOKED = "looked";

const KEYS = { id: int(), publicKey: str(), token: str() };
const KeyRows = notifyPlugin.table("keys", { version: 1, columns: KEYS, key: ["id"] });

const Of = obj({ person: PersonId });

export const Store = notifyPlugin.local("store", {
	version: 2,
	params: {},
	members: {
		devices: queries(DeviceRow, { all: obj({}), of: Of, one: obj({ person: PersonId, device: str() }) }),
		told: queries(ToldRow, { of: Of }),
		keys: queries(obj(KEYS), { all: obj({}) }),
		live: queries(NoteRow, { of: obj({ person: PersonId, device: str() }) }),
		/** What the app of this device shows next. */
		putLive: method(NoteRow),
		/** Takes away the notes of this device whose tag is not in `keep`. */
		keepLive: method(obj({ person: PersonId, device: str(), keep: arr(str()) })),
		/** Tells this device from now on; the same browser of someone who was signed in there before no more. */
		putDevice: method(DeviceRow),
		/** With a person's last device goes what they were told. */
		dropDevice: method(obj({ person: PersonId, device: str() })),
		tell: method(obj({ person: PersonId, rows: arr(ToldRow), drop: arr(str()) })),
		/** `null`: there is none that can be read. */
		setKeys: method(nullable(obj({ publicKey: str(), token: str() }))),
	},
});

export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Store, (_params, self) => {
		const devices = self.table(Devices);
		const told = self.table(Telling);
		const keys = self.table(KeyRows);
		const live = self.table(Live);
		return {
			devices: self.queries(
				devices,
				{ map: (row) => ({ ...row }) },
				{
					all: (_args: Record<string, never>) =>
						query(Devices)
							.orderBy((row) => row.person)
							.orderBy((row) => row.device),
					of: ({ person }: Static<typeof Of>) => query(Devices).where((row) => eq(row.person, person)),
					one: ({ person, device }: { person: PersonId; device: string }) =>
						query(Devices)
							.where((row) => eq(row.person, person))
							.where((row) => eq(row.device, device)),
				},
			),
			told: self.queries(
				told,
				{
					map: ({ person: _person, kind, out, ...row }) => ({
						...row,
						kind: kind as ToldRow["kind"],
						out: out === 1,
					}),
				},
				{ of: ({ person }: Static<typeof Of>) => query(Telling).where((row) => eq(row.person, person)) },
			),
			keys: self.queries(
				keys,
				{ map: (row) => ({ ...row }) },
				{ all: (_args: Record<string, never>) => query(KeyRows) },
			),
			live: self.queries(
				live,
				{ map: (row) => ({ ...row }) },
				{
					of: ({ person, device }: { person: PersonId; device: string }) =>
						query(Live)
							.where((row) => eq(row.person, person))
							.where((row) => eq(row.device, device)),
				},
			),
			putLive: (row, ctx) =>
				self.tx(async (tx) => {
					// A device turned off meanwhile: nothing to leave for it.
					if ((await tx.get(devices, { person: row.person, device: row.device })) === undefined) return null;
					tx.put(live, row);
					return null;
				}, ctx),
			keepLive: ({ person, device, keep }, ctx) =>
				self.tx(async (tx) => {
					for await (const one of tx.rows(
						live,
						query(Live)
							.where((row) => eq(row.person, person))
							.where((row) => eq(row.device, device)),
					))
						if (!keep.includes(one.tag)) tx.delete(live, { person, device, tag: one.tag });
					return null;
				}, ctx),
			putDevice: (row, ctx) =>
				self.tx(async (tx) => {
					// A browser's push subscription names it: a newer one at the same address replaces the old. An app's own
					// notifications have no address of their own: each device is its own row.
					if (row.endpoint !== NATIVE) {
						const same: DeviceRow[] = [];
						for await (const one of tx.rows(devices, query(Devices)))
							if (one.endpoint === row.endpoint && (one.person !== row.person || one.device !== row.device))
								same.push(one);
						for (const { person, device } of same) tx.delete(devices, { person, device });
					}
					tx.put(devices, row);
					const { person, seenAt: at } = row;
					if ((await tx.get(told, { person, key: BEGUN })) === undefined)
						tx.put(told, {
							...{ person, key: BEGUN, place: "", stamp: at, kind: "none", title: "", go: "", tag: "" },
							...{ at, out: 0 },
						});
					return null;
				}, ctx),
			dropDevice: ({ person, device }, ctx) =>
				self.tx(async (tx) => {
					let left = 0;
					for await (const one of tx.rows(
						devices,
						query(Devices).where((row) => eq(row.person, person)),
					))
						if (one.device !== device) left++;
					tx.delete(devices, { person, device });
					for await (const one of tx.rows(
						live,
						query(Live)
							.where((row) => eq(row.person, person))
							.where((row) => eq(row.device, device)),
					))
						tx.delete(live, { person, device, tag: one.tag });
					if (left === 0) tx.deleteWhere(told, (row) => eq(row.person, person));
					return null;
				}, ctx),
			tell: ({ person, rows, drop }, ctx) =>
				self.tx(async (tx) => {
					for (const { out, ...row } of rows) tx.put(told, { person, ...row, out: out ? 1 : 0 });
					for (const key of drop) tx.delete(told, { person, key });
					return null;
				}, ctx),
			setKeys: (now, ctx) =>
				self.tx(async (tx) => {
					if (now === null) tx.delete(keys, { id: 0 });
					else tx.put(keys, { id: 0, ...now });
					return null;
				}, ctx),
		};
	});
}
