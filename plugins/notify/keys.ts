// This Pi's key for push services, made when the first device is turned on. Its private half is kept by Pi's own Secrets,
// under a thing of this plugin's; one that can't be read any more (a restored backup) is replaced, and the devices
// subscribe anew when Pi is next opened there.
import {
	type Ctx,
	type FacetHost,
	method,
	nullable,
	obj,
	type PiRoamPrincipal,
	str,
	type ThingId,
	until,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { KeysKind } from "./contract.ts";
import { notifyPlugin } from "./plugin.ts";
import { type Keys, newKeys } from "./push.ts";
import { Store } from "./store.ts";

const TRIES = 20;

export const KeyKeeper = notifyPlugin.local("key-keeper", {
	version: 1,
	params: {},
	members: {
		/** The public half, made where there is none. */
		publicKey: method(obj({}), str()),
		/** Both, to sign with; `null` where there are none that can be read. */
		both: method(obj({}), nullable(obj({ publicKey: str(), privateKey: str() }))),
	},
});

export function serveKeys(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KeyKeeper, (_params, self) => {
		const store = self.get(Store, {});
		const secrets = self.get(Secrets, {});
		let known: Keys | undefined;
		let last: Promise<unknown> = Promise.resolve();
		/** One after another: two devices turned on at once get the same key. */
		const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
			const turn = last.then(run);
			last = turn.catch(() => undefined);
			return turn;
		};
		const place = self.get(OneThing, { kind: KeysKind.name });
		/** Pi makes it as the plugin first loads: waited for. */
		const thingOf = (ctx: Ctx<PiRoamPrincipal>) => until(place.thing, (thing) => thing !== "", ctx);
		const read = async (ctx: Ctx<PiRoamPrincipal>): Promise<Keys | undefined> => {
			if (known !== undefined) return known;
			const [row] = (await store.keys.all.page({}, 1, ctx)).items;
			if (row === undefined) return undefined;
			try {
				const { publicKey, token } = row;
				known = await withSecret(
					secrets,
					{ thing: await thingOf(ctx), token },
					(value) => ({ publicKey, privateKey: Buffer.from(value).toString("utf8") }),
					ctx,
				);
				return known;
			} catch (error) {
				if (!valueUnavailable(error)) throw error;
				await store.setKeys(null, ctx);
				return undefined;
			}
		};
		/** Right after a start of Pi its vault may not be ready yet. */
		const put = async (thing: ThingId, value: string, ctx: Ctx<PiRoamPrincipal>): Promise<string> => {
			for (let tries = 1; ; tries++) {
				try {
					return await secrets.put({ thing, value: Buffer.from(value, "utf8") }, ctx);
				} catch (error) {
					if (tries >= TRIES || ctx.abortSignal?.aborted) throw error;
					await new Promise((resolve) => setTimeout(resolve, 500));
				}
			}
		};
		return {
			publicKey: (_args, ctx) =>
				inTurn(async () => {
					const there = await read(ctx);
					if (there !== undefined) return there.publicKey;
					const made = newKeys();
					const thing = await thingOf(ctx);
					const token = await put(thing, made.privateKey, ctx);
					await store.setKeys({ publicKey: made.publicKey, token }, ctx);
					// One put before a crash kept its token goes.
					await secrets.keepOnly({ thing, tokens: [token] }, ctx);
					known = made;
					return made.publicKey;
				}),
			both: (_args, ctx) => inTurn(async () => (await read(ctx)) ?? null),
		};
	});
}
