import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, ThingsList, until, withTicks } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { VoiceInputSettingsKind } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let server: Awaited<ReturnType<typeof testServer>> | undefined;
afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

describe("the Gemini key in Pi's Secrets", () => {
	it("is stored, replaces, clears, and the environment stays the fallback", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const me = await owner(server, context);
		const pi = await server.host.root(async (ctx) => (await ctx.get(Things, {}, ctx)).pi({}, ctx), context);
		const thing = await server.host.root(async (ctx) => {
			const listed = await ctx.get(ThingsList, { workspace: pi, kind: VoiceInputSettingsKind.name, from: "" });
			for (let i = 0; i < 100; i++) {
				const list = await listed.list.watch(ctx);
				const id = list.value.rows.findLast((row) => !row.hidden)?.thing;
				await list.stop();
				if (id !== undefined) return id;
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
			throw new Error("the settings thing is not seeded in Pi");
		}, context);
		const probe = async (): Promise<{ key: boolean; setup: { state: string } }> => {
			const token = server!.token(me);
			const res = await fetch(`http://127.0.0.1:${server!.port}/x/estebanforge.voiceinput/probe?workspace=${pi}`, {
				headers: { Authorization: `Bearer ${token}` },
			});
			assert.equal(res.status, 200);
			return (await res.json()) as { key: boolean; setup: { state: string } };
		};
		const asMe = <T>(fn: (ctx: Parameters<Parameters<typeof server.host.root>[0]>[0]) => Promise<T>) =>
			server!.host.root(fn, context, { principal: me });
		// The env fallback is off: a key env name nothing sets.
		await asMe(async (ctx) => {
			const ref = await ctx.get(VoiceInputSettingsKind.contract, { workspace: pi, thing });
			await withTicks(ref, "edit")!.set({ keyEnv: "VOICE_TEST_MISSING_KEY" }, ctx);
		});
		assert.equal((await probe()).key, false);
		// Saved in Secrets.
		await asMe(async (ctx) => {
			const ref = await ctx.get(VoiceInputSettingsKind.contract, { workspace: pi, thing });
			await withTicks(ref, "edit")!.setKey({ key: "secret-key-one" }, ctx);
			assert.equal(withTicks(ref, "read")?.keySet.value, true);
		});
		assert.equal((await probe()).key, true);
		// Replaced, then cleared: the environment fallback is still off, so no key.
		await asMe(async (ctx) => {
			const ref = await ctx.get(VoiceInputSettingsKind.contract, { workspace: pi, thing });
			const edit = withTicks(ref, "edit")!;
			await edit.setKey({ key: "secret-key-two" }, ctx);
			await edit.clearKey({}, ctx);
			assert.equal(withTicks(ref, "read")?.keySet.value, false);
		});
		assert.equal((await probe()).key, false);
	});
});
