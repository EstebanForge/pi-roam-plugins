// What a person chose, as it is kept: over what holds at first, and from before a choice could say on.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	method,
	obj,
	openStore,
	PersonId,
	type PiRoamPrincipal,
	Server,
	SessionId,
	sqliteBackend,
} from "@earendil-works/pi-roam/v1";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { Choices, offFor, RowsV1, serveChoices } from "../choices.ts";
import { repliesPlugin } from "../plugin.ts";

it("has a choice win over what holds at first, either way", () => {
	const [a, b, c] = ["a", "b", "c"] as SessionId[] as [SessionId, SessionId, SessionId];
	const atFirst = [{ session: a }, { session: b }];
	assert.deepEqual(offFor([], atFirst), [a, b]);
	assert.deepEqual(offFor([{ session: a, on: true }], atFirst), [b]);
	assert.deepEqual(offFor([{ session: a, on: false }], [{ session: a }]), [a]);
	assert.deepEqual(
		offFor(
			[
				{ session: b, on: true },
				{ session: c, on: false },
			],
			[{ session: a }],
		),
		[a, c],
	);
});

it("reads what was turned off before a choice could say on", async () => {
	const key = { person: "ann" as PersonId, session: "s" as SessionId };
	const Old = repliesPlugin.local("choices", {
		version: 1,
		params: {},
		members: { off: method(obj({ person: PersonId, session: SessionId })) },
	});
	const old = defineFacet((host) => {
		host.serve(Old, (_params, self) => {
			const rows = self.table(RowsV1);
			return {
				off: (row, ctx) =>
					self.tx(async (tx) => {
						tx.put(rows, { ...row, at: 7 });
						return null;
					}, ctx),
			};
		});
	});
	const path = join(await mkdtemp(join(tmpdir(), "replies-")), "store.db");
	for (const facet of [old, defineFacet((host) => serveChoices(host))]) {
		const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
		const host = createHost<PiRoamPrincipal>({
			address: Server(),
			principal: { kind: "server" },
			principalKey: callerKey,
			store,
			// Nobody here says which sessions are removed.
			onError: (error) => assert.equal(error.kind, "registry_undeclared"),
		});
		try {
			await host.load([{ name: "replies", facet }], context);
			if (facet === old) await (await host.get(Old, {}, context)).off(key, context);
			else {
				const { rows } = await host.get(Choices, {}, context);
				const { items } = await rows.of.page({ person: key.person }, 5, context);
				assert.deepEqual(items, [{ ...key, on: false, at: 7 }]);
			}
		} finally {
			await host.close(context);
			await store.close(context);
		}
	}
});
