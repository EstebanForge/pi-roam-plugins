// What older versions kept is still read: version 1 held the replies alone, version 2 also the words and `point`,
// version 3 not which answer's own next steps they were.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import {
	arr,
	bool,
	BACKGROUND_CONTEXT as context,
	createHost,
	defineFacet,
	type Facet,
	type Host,
	int,
	keyed,
	method,
	nullable,
	obj,
	openStore,
	type PiRoamPrincipal,
	type Schema,
	Server,
	sqliteBackend,
	str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerKey, openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import { repliesPlugin } from "../plugin.ts";
import { KeptReplies, Store, serveStore } from "../store.ts";

const [full, empty] = ["1", "2"] as ConversationKey[] as [ConversationKey, ConversationKey];
const replies = ["Commit it", "Archive this session"];
const steps = [
	{ kind: "say", text: "Commit it" },
	// What was words is done by the press now.
	{ kind: "do", action: "estebanforge.replies.archive" },
];
const V1 = obj({ answer: int(), replies: arr(str()) });
const V2 = obj({ answer: int(), replies: arr(str()), key: nullable(str()), point: bool() });
const V3 = obj({ answer: int(), replies: arr(str()), key: nullable(str()) });

it("reads the replies version 1 kept", () => reads(1, V1, { answer: 7, replies }, null));
it("reads the replies version 2 kept", () =>
	reads(2, V2, { answer: 7, replies, key: "Shall I commit it?", point: false }, "Shall I commit it?"));
it("reads the replies version 3 kept", () =>
	reads(3, V3, { answer: 7, replies, key: "Shall I commit it?" }, "Shall I commit it?"));
it("takes replies without marked words for the answer's own steps, as only those came so", () =>
	reads(3, V3, { answer: 7, replies, key: null }, null));

it("reads the replies version 4 kept, Archive as the press it is now", async () => {
	const from4 = KeptReplies.migrate?.(
		{ suggested: { answer: 7, replies, key: null }, stepsOf: null } as never,
		4,
		context,
	);
	assert.deepEqual(KeptReplies.migrate?.(from4 as never, 5, context), from4, "version 5 as it is");
	assert.deepEqual(from4, { suggested: { answer: 7, steps, key: null }, stepsOf: null });
});

/** A store that `version` wrote with `suggested` in it opens with that answer's replies and `key`. */
async function reads<T>(version: number, schema: Schema<T>, suggested: T, key: string | null) {
	const kept = obj({ suggested: nullable(schema) });
	const OldDocument = repliesPlugin.document("kept", {
		schema: kept,
		version,
		...(version === 1 ? {} : { migrate: () => assert.fail("nothing older is in it") }),
		keyed: true,
		persist: true,
		initial: () => ({ suggested: null }) as never,
		checkpointWhen: () => true,
	});
	const OldStore = repliesPlugin.local("store", {
		version: 1,
		params: {},
		members: { kept: keyed(kept), put: method(obj({ conversation: ConversationKey, suggested: nullable(schema) })) },
	});
	const old = defineFacet((host) => {
		host.serve(OldStore, (_params, self) => {
			const document = self.document(OldDocument);
			return {
				kept: document,
				put: (given, ctx) =>
					self.tx(async (tx) => {
						(await tx.draft(document, given.conversation)).suggested = given.suggested as never;
						return null;
					}, ctx),
			};
		});
	});
	const path = join(await mkdtemp(join(tmpdir(), "replies-")), "store.db");
	await on(path, old, async (host) => {
		const store = await host.get(OldStore, {}, context);
		await store.put({ conversation: full, suggested }, context);
		await store.put({ conversation: empty, suggested }, context);
		await store.put({ conversation: empty, suggested: null }, context);
	});
	await on(
		path,
		defineFacet((host) => serveStore(host)),
		async (host) => {
			const store = await host.get(Store, {}, context);
			assert.deepEqual(await store.kept.get(full, context), {
				suggested: { answer: 7, steps, key },
				stepsOf: key === null ? 7 : null,
			});
			assert.deepEqual(await store.kept.get(empty, context), { suggested: null, stepsOf: null });
		},
	);
}

/** A host on the store file at `path` with `facet` loaded, for `work`; closed after it. */
async function on(path: string, facet: Facet<PiRoamPrincipal>, work: (host: Host<PiRoamPrincipal>) => Promise<void>) {
	const store = await openStore(sqliteBackend(await openNodeSqliteDatabase(path)), context);
	const host = createHost<PiRoamPrincipal>({
		address: Server(),
		principal: { kind: "server" },
		principalKey: callerKey,
		store,
		onError: (error) => assert.fail(error.kind),
	});
	try {
		await host.load([{ name: "replies", facet }], context);
		await work(host);
	} finally {
		await host.close(context);
		await store.close(context);
	}
}
