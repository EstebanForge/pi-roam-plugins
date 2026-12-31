// Who has turned the replies off or on in which session, kept on the server: the same on all of a person's devices, there
// after a restart, and known without starting the session's worker. Where a person chose nothing they are on, but off where
// another plugin says so (`OffAtFirst`).
import {
	bool,
	type Ctx,
	contribute,
	eq,
	evolveTable,
	type FacetHost,
	int,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	until,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionRemoved } from "@earendil-works/pi-roam/v1/server/sessions";
import { SessionHere } from "@earendil-works/pi-roam/v1/sessions";
import type { OffAtFirst } from "./contract.server.ts";
import { repliesPlugin } from "./plugin.ts";

/** At most as many of a person's sessions, the last chosen first, and of a session's people. */
export const CHOICES_MAX = 1_000;

const Choice = obj({ person: PersonId, session: SessionId, on: bool(), at: int() });

/** Exported for the test that opens a store of before. */
export const RowsV1 = repliesPlugin.table("offs", {
	version: 1,
	columns: { person: PersonId, session: SessionId, at: int() },
	key: ["person", "session"],
	indexes: { by_session: ["session"], by_person: ["person", "at"] },
});
/** Version 2: a row can say on too. Until then each said off. */
const Rows = evolveTable(RowsV1, (t) => t.add("on", bool({ default: false })));

/** The rows and their writes. Server code of this plugin only: it checks no caller. */
export const Choices = repliesPlugin.local("choices", {
	version: 2,
	params: {},
	members: {
		rows: queries(Choice, { of: obj({ person: PersonId }), here: obj({ session: SessionId }) }),
		choose: method(obj({ person: PersonId, session: SessionId, on: bool() })),
		forget: method(obj({ person: PersonId, session: SessionId })),
	},
});

export function serveChoices(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Choices, (_params, self) => {
		const rows = self.table(Rows);
		return {
			rows: self.queries(
				rows,
				{ map: (row) => ({ ...row }) },
				{
					of: ({ person }: { person: PersonId }) =>
						query(Rows)
							.where((row) => eq(row.person, person))
							.orderBy((row) => row.at, "desc"),
					here: ({ session }: { session: SessionId }) => query(Rows).where((row) => eq(row.session, session)),
				},
			),
			choose: (choice, ctx) =>
				self.tx(async (tx) => {
					tx.put(rows, { ...choice, at: Date.now() });
					return null;
				}, ctx),
			forget: (key, ctx) =>
				self.tx(async (tx) => {
					tx.delete(rows, key);
					return null;
				}, ctx),
		};
	});
	contribute(host, repliesPlugin.id("forgetting"), (self) => {
		const choices = self.get(Choices, {});
		self.contribute(SessionRemoved, async (session, ctx) => {
			const { items } = await choices.rows.here.page({ session }, CHOICES_MAX, ctx);
			for (const { person } of items) await choices.forget({ person, session }, ctx);
		});
	});
}

/** The sessions where the replies are off for a person who chose `rows`; `atFirst`: where they are without a choice. */
export function offFor(
	rows: readonly { readonly session: SessionId; readonly on: boolean }[],
	atFirst: OffAtFirst,
): SessionId[] {
	const off = new Set(atFirst.map(({ session }) => session));
	for (const { session, on } of rows) off[on ? "delete" : "add"](session);
	return [...off];
}

/**
 * Whether anyone in `session` wants replies, asked as the server. Where they are on at first and nobody turned them off,
 * yes; where they are off at first and nobody turned them on, no. Else only someone who is there counts, having said
 * something (`said`) or having it open, and may write: who may come one day costs no request.
 */
export async function isWanted(
	session: SessionId,
	said: readonly PersonId[],
	offAtFirst: OffAtFirst,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<boolean> {
	const { items } = await (await ctx.get(Choices, {})).rows.here.page({ session }, CHOICES_MAX, ctx);
	const atFirst = !offAtFirst.some((one) => one.session === session);
	if (items.every(({ on }) => on === atFirst)) return atFirst;
	const here = await until((await ctx.get(SessionHere, { session })).list, () => true, ctx);
	const chosen = new Map(items.map(({ person, on }) => [person, on]));
	for (const person of new Set([...said, ...here.rows.map((row) => row.person)]))
		if ((chosen.get(person) ?? atFirst) && (await maySend(session, person, ctx))) return true;
	return false;
}

/** Whether `person` may write in `session`: no one else is shown any. */
export const maySend = async (session: SessionId, person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> =>
	(await ticksOf(session, person, ctx))?.includes("send") === true;

/** Whether `person` may open `session`, if only to read. */
export const mayOpen = async (session: SessionId, person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> =>
	(await ticksOf(session, person, ctx)) !== undefined;

async function ticksOf(session: SessionId, person: PersonId, ctx: Ctx<PiRoamPrincipal>) {
	const key = callerKey({ kind: "person", person, name: "" });
	const access = await ctx.get(SessionAccess, { session, callerKey: key });
	return (await until(access.answer, () => true, ctx))?.ticks;
}
