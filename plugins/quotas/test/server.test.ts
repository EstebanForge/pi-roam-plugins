import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	type ThingId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { QuotasSettingsKind } from "../contract.ts";
import { cleanOrder, DEFAULT_SETTINGS } from "../lib/settings.ts";
import { quotasPlugin } from "../plugin.ts";
import quotasServer, { settingsAt } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof QuotasSettingsKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: quotasPlugin.name, root: ROOT, server: quotasServer },
		QuotasSettingsKind,
		context,
	);
});
afterEach(() => k.close());

/** The settings thing seeded in Pi, once the things layer has made it. */
async function seeded(ctx: Ctx<PiRoamPrincipal>): Promise<ThingId> {
	const one = await ctx.get(OneThing, { kind: QuotasSettingsKind.name });
	await until(one.thing, (thing) => thing !== "", within("the seeded settings", ctx));
	return one.thing.value as ThingId;
}

describe("the quotas settings thing", () => {
	it("is seeded in Pi with every provider off in canonical order", async () => {
		await k.host.root(async (ctx) => {
			await seeded(ctx);
			const { settings } = await settingsAt(k.pi, ctx);
			assert.deepEqual(settings.enabled, []);
			assert.deepEqual(settings.order, DEFAULT_SETTINGS.order);
		}, context);
	});

	it("is set through Edit, normalized and read back at the place it applies", async () => {
		const ann = await k.person("Ann");
		const thing = await k.host.root((ctx) => seeded(ctx), context);
		await k.holding(ann, k.pi, thing, async (ref, ctx) => {
			await ref.set!({ enabled: ["zai", "claude"], order: ["minimax", "claude"] }, ctx);
			await until(ref.enabled!, (value) => value.length === 2, within("the enabled providers", ctx));
			assert.deepEqual(withTicks(ref, "read")?.order.value, cleanOrder(["minimax", "claude"]));
		});
		await k.host.root(async (ctx) => {
			const { settings } = await settingsAt(k.pi, ctx);
			assert.deepEqual(settings.enabled, ["claude", "zai"]);
			assert.equal(settings.order[0], "minimax");
			assert.equal(settings.order[1], "claude");
		}, context);
	});

	it("refuses an unknown provider id", async () => {
		const ann = await k.person("Ann");
		const thing = await k.host.root((ctx) => seeded(ctx), context);
		await k.holding(ann, k.pi, thing, async (ref, ctx) => {
			await assert.rejects(() => ref.set!({ enabled: ["ghost"] }, ctx), /unknown provider: ghost/);
		});
	});

	it("gives a viewer Read and no Edit", async () => {
		const ann = await k.person("Ann");
		const thing = await k.host.root((ctx) => seeded(ctx), context);
		await k.role(k.pi, thing, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, thing, async (ref) => {
			assert.equal(ref.set, undefined);
			assert.notEqual(withTicks(ref, "read"), undefined);
		});
	});
});
