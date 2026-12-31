// A Pi with sessions that answer, a push service of this machine, and devices of its owner that are on.
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PersonId,
	type PiRoamPrincipal,
	type PluginName,
	type SignInId,
	sessionOf,
	type ThingId,
	uuidv7,
	type WorkspaceId,
	until as waitFor,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { AgentConversation, ROOT_MAIN, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type PagePerson, type TestServer, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";
import { Device } from "../contract.ts";
import type { Said } from "../deliver.ts";
import { Store } from "../store.ts";
import { type BrowserKeys, browserKeys, decrypted, type receiver } from "./receiver.ts";

export const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Service = Awaited<ReturnType<typeof receiver>>;
type Server = Ctx<PiRoamPrincipal>;
type Phone = {
	readonly id: string;
	readonly path: string;
	readonly keys: BrowserKeys;
	readonly me: PiRoamPrincipal;
	readonly signIn: SignInId;
};

export function piOf(server: TestServer, owner: PagePerson, service: Service) {
	let models: ThingId | undefined;
	const asServer = <T>(fn: (ctx: Server) => Promise<T>) => server.host.root(fn, context);
	const as = <T>(principal: PiRoamPrincipal, fn: (ctx: Server) => Promise<T>) =>
		server.host.root(fn, context, { principal });
	const signIn = async (person: PersonId = owner.person): Promise<SignInId> =>
		asServer(async (ctx) => {
			const given = {
				person,
				name: "Ann",
				provider: "test",
				subject: person,
				label: "Phone",
				kind: "browser",
			} as const;
			return (await (await ctx.get(SignIns, {})).issue(given, ctx)).signIn;
		});
	const deviceOf = ({ id }: Pick<Phone, "id">, ctx: Server) => ctx.get(Device, { device: id });
	return {
		asServer,
		as,
		/** A phone of `person`'s that is on. */
		phone: async (name: string, person: PagePerson = owner): Promise<Phone> => {
			const given = await signIn(person.person);
			const phone = {
				id: Buffer.from(name.padEnd(8, "-")).toString("hex"),
				path: `/${uuidv7()}/${name}`,
				keys: browserKeys(),
				signIn: given,
				me: { ...person, signIn: given },
			};
			await as(phone.me, async (ctx) =>
				(await deviceOf(phone, ctx)).turnOn(
					{
						endpoint: `${service.origin}${phone.path}`,
						...phone.keys.address,
						origin: "https://pi.example.com",
						zone: "UTC",
						pressed: false,
					},
					ctx,
				),
			);
			return phone;
		},
		/** An app of `person`'s that shows the notes itself, as the Pi Roam Android client does. */
		native: async (name: string, person: PagePerson = owner): Promise<Phone> => {
			const given = await signIn(person.person);
			const phone = {
				id: Buffer.from(name.padEnd(8, "-")).toString("hex"),
				path: `native/${name}`,
				keys: browserKeys(),
				signIn: given,
				me: { ...person, signIn: given },
			};
			await as(phone.me, async (ctx) =>
				(await deviceOf(phone, ctx)).turnOnNative(
					{ origin: "http://127.0.0.1:7832", zone: "UTC", pressed: false },
					ctx,
				),
			);
			return phone;
		},
		/** The notes Pi left for `phone`, for its page to hand to its app; the oldest first. */
		notesOn: ({ id }: Pick<Phone, "id">) =>
			asServer(async (ctx) => {
				const rows = (await (await ctx.get(Store, {})).live.of.page({ person: owner.person, device: id }, 50, ctx))
					.items;
				return rows
					.map((row) => ({ n: row.n, tag: row.tag, title: row.title, body: row.body, go: row.go }))
					.sort((a, b) => a.n - b.n);
			}),
		/** What `phone`'s page sees of its device: whether it is on, and what may still show. */
		deviceOn: ({ id }: Pick<Phone, "id">) =>
			as(owner, async (ctx) => {
				const held = await deviceOf({ id }, ctx);
				const [on, out] = await Promise.all([
					waitFor(held.on, () => true, within("the device is on", ctx)),
					waitFor(held.out, () => true, within("what may show", ctx)),
				]);
				return { on, out };
			}),
		/** What came on `phone`, the oldest first. */
		cameOn: ({ path, keys }: Phone): Said[] =>
			service.came.filter((one) => one.path === path).map(({ body }) => JSON.parse(decrypted(body, keys)) as Said),
		project: (name: string, script: Parameters<typeof testModelProvider>[1]["script"]) =>
			asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const provider = await testModelProvider(server, { workspace: pi, by: owner, script }, context);
				models = provider as unknown as ThingId;
				const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
				const by = { kind: "person", person: owner.person } as const;
				const input = { folder: "/tmp", model } as never;
				return (await makeWorkspace(things, Project, { workspace: pi, name, input, by }, ctx)).workspace;
			}),
		/** Every session fails from now on: the last project's models are gone. */
		withoutModels: () =>
			asServer(async (ctx) => (await ctx.get(Things, {})).remove({ thing: models as ThingId }, ctx)),
		session: (project: WorkspaceId, name: string) =>
			asServer(async (ctx) => {
				const by = { kind: "person", person: owner.person } as const;
				const given = { workspace: project, name, input: {}, by };
				return (await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, given, ctx)).workspace;
			}),
		/** The owner says something, as a page of theirs does. */
		ask: (session: WorkspaceId, text: string) =>
			as(owner, async (ctx) => {
				const conversation = await ctx.get(AgentConversation, {
					session: sessionOf(session),
					conversation: ROOT_MAIN,
				});
				await conversation.submit!({ parts: [text], whenBusy: "followUp", requestId: uuidv7() }, ctx);
			}),
		/** A plugin or another session's agent says something. */
		tell: (session: WorkspaceId, plugin: string) =>
			asServer(async (ctx) =>
				(await ctx.get(SessionControl, { session: sessionOf(session) })).send(
					{
						text: "Something came.",
						author: { kind: "plugin", plugin: plugin as PluginName, name: "Somebody" },
						requestId: uuidv7(),
					},
					ctx,
				),
			),
	};
}

/** Waits until `holds`, within the test's own time. */
export async function until(what: string, holds: () => boolean | Promise<boolean>, within = 20_000): Promise<void> {
	const end = Date.now() + within;
	while (!(await holds())) {
		if (Date.now() > end) throw new Error(`it never came to this: ${what}`);
		await pause(50);
	}
}
