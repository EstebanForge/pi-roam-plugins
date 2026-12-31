// One browser of a person's, as its pages see it and turn it on or off.
import {
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { Device, Front } from "./contract.ts";
import type { Delivery } from "./deliver.ts";
import { KeyKeeper } from "./keys.ts";
import { messages } from "./messages.ts";
import { isService } from "./push.ts";
import { outOf } from "./rules.ts";
import { GREETING } from "./service.ts";
import { type DeviceRow, NATIVE, Store } from "./store.ts";

const IN = allow({});
const OUT = deny("notify: only a person's own");
const people = (_params: object, principal: PiRoamPrincipal) => constant(principal.kind === "person" ? IN : OUT);

export function serveDevices(host: FacetHost<PiRoamPrincipal>, delivery: () => Delivery | undefined): void {
	host.serve(Front, () => ({}), { admit: people });
	host.serve(
		Device,
		({ device }, principal, _admitted, self) => {
			// Admitted: a person.
			const { person } = principal as Extract<PiRoamPrincipal, { kind: "person" }>;
			const store = self.get(Store, {});
			const keys = self.get(KeyKeeper, {});
			const runtime = self.registry(ServerRuntime);
			const mine = self.liveQuery(store.devices.one, { person, device }, { first: 1 });
			const key = self.writable("");
			self.open(
				async (ctx) => {
					const now = await runtime.value.host.root(async (server) => keys.publicKey({}, server), ctx);
					key.set(now);
				},
				() => {},
			);
			return {
				on: self.derive(
					[mine, key],
					([{ rows }, now]) =>
						rows[0] !== undefined && (rows[0].endpoint === NATIVE || now === "" || rows[0].key === now),
				),
				key: self.derive([key], ([now]) => now),
				out: self.derive([self.liveQuery(store.told.of, { person }, { first: 1_000 })], ([{ rows }]) =>
					outOf(new Map(rows.map((row) => [row.key, row]))),
				),
				notes: self.derive([self.liveQuery(store.live.of, { person, device }, { first: 50 })], ([{ rows }]) =>
					rows.map(({ n, tag, title, body, go }) => ({ n, tag, title, body, go })),
				),
				turnOn: async ({ endpoint, p256dh, auth, origin, zone, pressed }, ctx) => {
					const signIn = signInOf(ctx);
					if (signIn === undefined || !isService(endpoint, process.env.NOTIFY_PUSH))
						throw invalid("args", "notify: no push service this device could be told through", {
							message: messages.message("deviceNone"),
						});
					const row: DeviceRow = {
						person: person as PersonId,
						device,
						signIn,
						endpoint,
						p256dh,
						auth,
						key: await keys.publicKey({}, ctx),
						origin,
						zone,
						seenAt: Date.now(),
					};
					await store.putDevice(row, ctx);
					if (pressed)
						await delivery()?.greet(
							row,
							{ tag: GREETING, title: messages("works"), body: messages("worksLine"), go: "/" },
							ctx,
						);
					return null;
				},
				turnOnNative: async ({ origin, zone, pressed }, ctx) => {
					const signIn = signInOf(ctx);
					if (signIn === undefined)
						throw invalid("args", "notify: no sign-in to tell this device through", {
							message: messages.message("deviceNone"),
						});
					const row: DeviceRow = {
						person: person as PersonId,
						device,
						signIn,
						endpoint: NATIVE,
						p256dh: "",
						auth: "",
						key: "",
						origin,
						zone,
						seenAt: Date.now(),
					};
					await store.putDevice(row, ctx);
					if (pressed)
						await delivery()?.greet(
							row,
							{ tag: GREETING, title: messages("works"), body: messages("worksLine"), go: "/" },
							ctx,
						);
					return null;
				},
				turnOff: async (_args, ctx) => {
					await store.dropDevice({ person, device }, ctx);
					return null;
				},
			};
		},
		{ admit: people },
	);
}

/** The sign-in the page that calls came with. */
const signInOf = ({ principal }: Ctx<PiRoamPrincipal>) => (principal?.kind === "person" ? principal.signIn : undefined);
