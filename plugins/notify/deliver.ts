// Brings what is told to a person's devices: each gets it encrypted for itself alone. One that is gone, or whose sign-in
// has ended, is forgotten.
import {
	BACKGROUND_CONTEXT,
	type Context,
	type PersonId,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import type { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { KeyKeeper } from "./keys.ts";
import { type Address, isService, type Keys, post, type Sending, type Sent, takesQuietly, topicOf } from "./push.ts";
import { GREETING } from "./service.ts";
import { type DeviceRow, NATIVE, type Store } from "./store.ts";
import { pause } from "./wait.ts";

/** What a notification says, as the device gets it. */
export type Shown = { readonly tag: string; readonly title: string; readonly body: string; readonly go: string };

/** What a device is sent. `n`: a later one knows more; `out`: the notifications that may still show, all others go. */
export type Said = { readonly n: number; readonly out: readonly string[]; readonly note?: Shown };

const HOUR = 60 * 60;
/** How long a phone that is off may still get it (seconds). */
const WORTH = 24 * HOUR;
/** Again after so long (ms) while the push service isn't there. */
const AGAIN = [10_000, 60_000, 5 * 60_000];
/** So often in a row a push service may refuse a device before it counts as gone. */
const REFUSALS_MAX = 5;
/** Chrome shows a line of its own once a page is told too much without showing anything. */
const QUIET_MAX = 6;
const DAY = 24 * HOUR * 1000;
const TAGS_MAX = 40;

export type Parts = {
	readonly store: Reference<typeof Store>;
	readonly keys: Reference<typeof KeyKeeper>;
	readonly signIns: Reference<typeof SignIns>;
	/** The devices with Pi open now, which hear of it there. */
	readonly open: () => ReadonlySet<string>;
	readonly signal: AbortSignal;
};

export class Delivery {
	readonly #parts: Parts;
	readonly #refused = new Map<string, number>();
	readonly #quietly = new Map<string, number[]>();
	/** The last `n` given: one after another, also within a millisecond. */
	#last = 0;

	constructor(parts: Parts) {
		this.#parts = parts;
	}

	/** Shows `note` on every device of `person`. `stands`: whether it is still to be shown, asked before a second try. */
	async show(
		person: PersonId,
		note: Shown,
		out: readonly string[],
		stands: () => boolean,
		ctx: Context,
	): Promise<void> {
		const said: Said = { n: this.#now(), out: out.slice(0, TAGS_MAX), note };
		await this.#toEach(person, ctx, (device, keys) => this.#send(device, said, WORTH, note.tag, keys, stands));
	}

	/** Takes what the person has seen off the devices that allow it without a word. */
	async tidy(person: PersonId, seen: string, out: readonly string[], ctx: Context): Promise<void> {
		const said: Said = { n: this.#now(), out: out.slice(0, TAGS_MAX) };
		await this.#toEach(person, ctx, async (device, keys) => {
			// An app's own notifications are kept where its page can hand them over: only what may still show stays.
			if (device.endpoint === NATIVE) {
				await this.#parts.store.keepLive(
					{ person: device.person, device: device.device, keep: [...out, GREETING] },
					ctx,
				);
				return;
			}
			if (!takesQuietly(device.endpoint) || this.#parts.open().has(device.device)) return;
			const before = (this.#quietly.get(device.device) ?? []).filter((at) => Date.now() - at < DAY);
			if (before.length >= QUIET_MAX) return;
			this.#quietly.set(device.device, [...before, Date.now()]);
			// In place of the notification itself, where the phone hasn't got it yet.
			await this.#send(device, said, HOUR, seen, keys, () => false);
		});
	}

	/** Shows `note` on one device alone, as an answer to what was pressed there. */
	async greet(device: DeviceRow, note: Shown, ctx: Context): Promise<void> {
		if (device.endpoint === NATIVE) {
			await this.#live(device, this.#now(), note);
			return;
		}
		const keys = await this.#parts.keys.both({}, ctx);
		if (keys !== null) await this.#send(device, { n: this.#now(), out: [], note }, HOUR, note.tag, keys, () => true);
	}

	#now(): number {
		this.#last = Math.max(Date.now(), this.#last + 1);
		return this.#last;
	}

	/** Leaves `note` for an app that shows them itself, for its page to hand over (`Device.note`). */
	async #live(device: DeviceRow, n: number, note: Shown): Promise<void> {
		await this.#parts.store.putLive(
			{
				person: device.person,
				device: device.device,
				n,
				tag: note.tag,
				title: note.title,
				body: note.body,
				go: note.go,
			},
			BACKGROUND_CONTEXT,
		);
	}

	async #toEach(
		person: PersonId,
		ctx: Context,
		does: (device: DeviceRow, keys: Keys | null) => Promise<void>,
	): Promise<void> {
		const { store, keys: keeper, signIns } = this.#parts;
		const devices = (await store.devices.of.page({ person }, 100, ctx)).items;
		if (devices.length === 0) return;
		const live = new Set<string>();
		let after: string | undefined;
		do {
			const page = await signIns.rows.ofPersonByLastUse.page(
				{ person },
				200,
				ctx,
				after === undefined ? undefined : { after },
			);
			for (const { signIn } of page.items) live.add(signIn);
			after = page.next;
		} while (after !== undefined);
		const keys = await keeper.both({}, ctx);
		await Promise.all(
			devices.map(async (device) => {
				// Signed out there, or subscribed with a key that is no more: that browser subscribes anew by itself. An app
				// that shows them itself needs no key.
				const native = device.endpoint === NATIVE;
				if (!live.has(device.signIn) || (!native && (keys === null || device.key !== keys.publicKey)))
					await this.#forget(device);
				else await does(device, keys);
			}),
		);
	}

	async #send(
		device: DeviceRow,
		said: Said,
		ttl: number,
		tag: string,
		keys: Keys | null,
		stands: () => boolean,
	): Promise<void> {
		if (device.endpoint === NATIVE) {
			if (said.note !== undefined) await this.#live(device, said.n, said.note);
			return;
		}
		if (keys === null) return;
		const sending: Sending = { text: JSON.stringify(said), ttl, topic: topicOf(tag), from: senderOf(device) };
		const sent = await this.#try(device, sending, keys);
		if (sent !== "later" || !stands()) return;
		// Behind whoever waits: the next notification doesn't wait for this one.
		void (async () => {
			for (const wait of AGAIN) {
				if (!(await pause(wait, this.#parts.signal)) || !stands()) return;
				if ((await this.#try(device, sending, keys)) !== "later") return;
			}
		})().catch((error: unknown) => reportError("notify: trying again", error));
	}

	async #try(device: DeviceRow, sending: Sending, keys: Keys): Promise<Sent> {
		const to: Address = device;
		if (!isService(to.endpoint, process.env.NOTIFY_PUSH)) return "refused";
		const sent = await post(to, sending, keys, this.#parts.signal);
		if (sent === "refused") {
			const times = (this.#refused.get(device.device) ?? 0) + 1;
			this.#refused.set(device.device, times);
			if (times === 1) reportError("notify: a push service refuses a device", new Error(new URL(to.endpoint).host));
			if (times >= REFUSALS_MAX) await this.#forget(device);
		} else if (sent === "gone") await this.#forget(device);
		else if (sent === "sent") this.#refused.delete(device.device);
		return sent;
	}

	async #forget({ person, device, endpoint, signIn }: DeviceRow): Promise<void> {
		const { store } = this.#parts;
		this.#refused.delete(device);
		// It may have come back meanwhile at another address, or with another sign-in.
		const [now] = (await store.devices.one.page({ person, device }, 1, BACKGROUND_CONTEXT)).items;
		if (now?.endpoint === endpoint && now?.signIn === signIn)
			await store.dropDevice({ person, device }, BACKGROUND_CONTEXT);
	}
}

/** Pi's address for a push service to complain to: Apple takes only one that could be real. */
const senderOf = ({ origin }: DeviceRow): string =>
	origin.startsWith("https://") ? origin : "mailto:pi@localhost.invalid";
