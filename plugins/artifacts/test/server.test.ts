// The artifacts contracts on the server: the session's worker declares an artifact and stores its files, a person
// present in the session lists and reads them, a person absent from it and another session's worker are refused, and a
// signed view address is refused to a caller with no sign-in.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ids, Place, person, TEST_PLACES, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Artifact, type ArtifactId, Artifacts, LEGACY_ARTIFACT_KIND } from "../contract.ts";
import { signedUrl, view } from "../server.ts";
import { ArtifactsStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

let server: Awaited<ReturnType<typeof testServer>> | undefined;
afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

/** Starts the plugin and makes a place `session` the tests declare artifacts in. */
async function start(): Promise<{ place: WorkspaceId }> {
	server = await testServer({ plugins: [ROOT, TEST_PLACES] }, context);
	const things = await thingsStore(server.host, context);
	const place = await things.makeWorkspace(
		{ kind: Place.name, workspace: things.pi, name: "Session", input: {}, by: { kind: "system", as: "owner" } },
		context,
	);
	return { place };
}

/** Runs `fn` as `principal` on the test server's host. */
function as<T>(principal: PiRoamPrincipal, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return server!.host.root(fn, context, { principal });
}

/** The worker of session `session`, as a session's own worker calls. */
function workerOf(session: WorkspaceId): PiRoamPrincipal {
	return { kind: "worker", session: session as unknown as SessionId };
}

/** A view-route request for stored file `ref` of `artifact` in `workspace`. */
function viewRequest(workspace: WorkspaceId, artifact: string, ref: string): Parameters<typeof view>[0] {
	return {
		method: "GET",
		path: `/x/estebanforge.artifacts/view/${workspace}/${artifact}/${ref}`,
		params: { workspace, artifact, ref },
		query: new URLSearchParams(),
		headers: new Headers(),
		origin: "http://127.0.0.1",
		provenance: {} as never,
		framer: undefined,
		nonce: "",
		remoteAddress: undefined,
		json: async () => null,
		body: async function* () {},
	};
}

describe("artifact contracts", () => {
	it("lets the session's worker declare an artifact and a present person read it", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		const id = await as(workerOf(place), async (ctx) => {
			const api = await ctx.get(Artifacts, { session });
			const write = withTicks(api, "write");
			assert.ok(write !== undefined, "the session's worker may write");
			const { artifact } = await write.create!(
				{ name: "Plan", input: { kind: "markdown", content: "# Plan" } },
				ctx,
			);
			const { ref } = await write.addFile!({ artifact, name: "shot.png", mime: "image/png", base64: PNG }, ctx);
			assert.match(ref, /^[0-9a-f]{12}$/);
			return artifact;
		});
		const ann = await person(server!, { name: "Ann", in: [place], role: "viewer" }, context);
		await as(ann, async (ctx) => {
			const api = await ctx.get(Artifacts, { session });
			assert.equal(withTicks(api, "write"), undefined, "a viewer may not write");
			const read = withTicks(api, "read");
			assert.ok(read !== undefined);
			let listed: { artifact: string; name: string; kind: string; createdAt: number } | undefined;
			await until(
				read.rows!,
				(rows) => {
					listed = rows.rows[0];
					return rows.rows.length === 1;
				},
				within("the artifact list", ctx),
			);
			assert.deepEqual({ ...listed, createdAt: 0 }, { artifact: id, name: "Plan", kind: "markdown", createdAt: 0 });
			const one = await ctx.get(Artifact, { session, artifact: id });
			const artifact = withTicks(one, "read");
			assert.ok(artifact !== undefined);
			assert.equal(artifact.found!.value, true);
			assert.equal(artifact.kind!.value, "markdown");
			assert.equal(artifact.content!.value, "# Plan");
			assert.equal(artifact.files!.value.length, 1);
		});
	});

	it("refuses an artifact to a person not in the session and to another session's worker", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		const stranger = await person(server!, { name: "Bob" }, context);
		await assert.rejects(
			as(stranger, async (ctx) => {
				await ctx.get(Artifacts, { session });
			}),
			/forbidden|not present/,
		);
		await assert.rejects(
			as({ kind: "worker", session: "other" as unknown as SessionId }, async (ctx) => {
				await ctx.get(Artifacts, { session });
			}),
			/forbidden|not present/,
		);
	});

	it("reads and writes nothing of another session's artifact through its own session", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		const things = await thingsStore(server!.host, context);
		const other = await things.makeWorkspace(
			{ kind: Place.name, workspace: things.pi, name: "Other", input: {}, by: { kind: "system", as: "owner" } },
			context,
		);
		const otherSession = other as unknown as SessionId;
		const id = await as(workerOf(place), async (ctx) => {
			const api = await ctx.get(Artifacts, { session });
			const write = withTicks(api, "write")!;
			const { artifact } = await write.create!(
				{ name: "Plan", input: { kind: "markdown", content: "# Plan" } },
				ctx,
			);
			await write.addFile!({ artifact, name: "shot.png", mime: "image/png", base64: PNG }, ctx);
			return artifact;
		});
		const eve = await person(server!, { name: "Eve", in: [other], role: "viewer" }, context);
		await as(eve, async (ctx) => {
			// The other session's id reads as absent: no content, no files.
			const one = await ctx.get(Artifact, { session: otherSession, artifact: id });
			const artifact = withTicks(one, "read")!;
			assert.equal(artifact.found!.value, false);
			assert.equal(artifact.content!.value, "");
			assert.equal(artifact.url!.value, "");
			assert.deepEqual(artifact.files!.value, []);
			await assert.rejects(artifact.view!({ ref: "0123456789ab" }, ctx), /no artifact/);
		});
		await assert.rejects(
			as(workerOf(other), async (ctx) => {
				const api = await ctx.get(Artifacts, { session: otherSession });
				await withTicks(api, "write")!.addFile!(
					{ artifact: id, name: "injected.png", mime: "image/png", base64: PNG },
					ctx,
				);
			}),
			/no artifact .* in this session/,
		);
	});

	it("refuses a malformed declaration", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		await assert.rejects(
			as(workerOf(place), async (ctx) => {
				const api = await ctx.get(Artifacts, { session });
				await withTicks(api, "write")!.create!({ name: "Empty", input: { kind: "markdown", content: "  " } }, ctx);
			}),
			/needs a body/,
		);
	});

	it("refuses a signed view address to a caller with no sign-in", async () => {
		await assert.rejects(signedUrl(undefined as never, undefined, "/x", {} as never), /sign-in/);
	});

	it("serves a stored file to a present signed-in person and refuses an absent one", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		const { artifact, ref } = await as(workerOf(place), async (ctx) => {
			const api = await ctx.get(Artifacts, { session });
			const write = withTicks(api, "write")!;
			const { artifact } = await write.create!({ name: "Shot", input: { kind: "images" } }, ctx);
			const { ref } = await write.addFile!({ artifact, name: "shot.png", mime: "image/png", base64: PNG }, ctx);
			return { artifact, ref };
		});
		const ann = await person(server!, { name: "Ann", in: [place], role: "viewer" }, context);
		const signedIn = { ...ann, signIn: ids.signIn("ann") };
		const answer = await as(signedIn, (ctx) => view(viewRequest(place, artifact, ref), ctx));
		assert.equal(answer.kind, "bytes");
		assert.equal(answer.kind === "bytes" ? answer.mime : "", "image/png");
		const bob = await person(server!, { name: "Bob" }, context);
		const denied = await as({ ...bob, signIn: ids.signIn("bob") }, (ctx) =>
			view(viewRequest(place, artifact, ref), ctx),
		);
		assert.deepEqual(denied, { kind: "error", status: 403 });
		const unsigned = await as(ann, (ctx) => view(viewRequest(place, artifact, ref), ctx));
		assert.deepEqual(unsigned, { kind: "error", status: 403 });
		// The artifact is not in another place: 404 even for a person present there.
		const things = await thingsStore(server!.host, context);
		const other = await things.makeWorkspace(
			{ kind: Place.name, workspace: things.pi, name: "Other", input: {}, by: { kind: "system", as: "owner" } },
			context,
		);
		const eve = await person(server!, { name: "Eve", in: [other], role: "viewer" }, context);
		const wrong = await as({ ...eve, signIn: ids.signIn("eve") }, (ctx) =>
			view(viewRequest(other, artifact, ref), ctx),
		);
		assert.deepEqual(wrong, { kind: "error", status: 404 });
	});

	it("adopts a legacy artifact thing into the store and removes the old thing", async () => {
		const { place } = await start();
		const session = place as unknown as SessionId;
		const things = await thingsStore(server!.host, context);
		const old = await things.make(
			{
				kind: LEGACY_ARTIFACT_KIND,
				workspace: place,
				name: "Old",
				input: { kind: "markdown", content: "# Old" },
				by: { kind: "system", as: "owner" },
			},
			context,
		);
		await server!.host.root(
			async (ctx) => {
				const store = await ctx.get(ArtifactsStore, {});
				await store.create(
					{
						artifact: old as unknown as ArtifactId,
						workspace: "" as WorkspaceId,
						name: "Old",
						kind: "markdown",
						content: "# Old",
						url: "",
						allowNetwork: false,
					},
					ctx,
				);
			},
			context,
			{ principal: { kind: "server" } },
		);
		const ann = await person(server!, { name: "Ann", in: [place], role: "viewer" }, context);
		await as(ann, async (ctx) => {
			const api = await ctx.get(Artifacts, { session });
			const read = withTicks(api, "read")!;
			let adopted = false;
			await until(
				read.rows!,
				(rows) => {
					adopted = rows.rows.some((row) => (row.artifact as string) === old && row.name === "Old");
					return adopted;
				},
				within("the adopted artifact", ctx),
			);
			assert.ok(adopted);
		});
		for (let i = 0; i < 200 && (await things.thing(old, context)) !== undefined; i++) {
			await new Promise((resolve) => setTimeout(resolve, 25));
		}
		assert.equal(await things.thing(old, context), undefined, "the old thing is removed");
	});
});
