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
import { ids, type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULTS } from "../config.ts";
import { VoiceInputSettingsKind } from "../contract.ts";
import { voiceInputPlugin } from "../plugin.ts";
import voiceInputServer, { settingsAt } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof VoiceInputSettingsKind>;
beforeEach(async () => {
	k = await kindServer(
		{ name: voiceInputPlugin.name, root: ROOT, server: voiceInputServer },
		VoiceInputSettingsKind,
		context,
	);
});
afterEach(() => k.close());

/** The settings thing seeded in Pi, once the things layer has made it. */
async function seeded(ctx: Ctx<PiRoamPrincipal>): Promise<ThingId> {
	const one = await ctx.get(OneThing, { kind: VoiceInputSettingsKind.name }, ctx);
	await until(one.thing, (thing) => thing !== "", within("the seeded settings", ctx));
	return one.thing.value as ThingId;
}

describe("the settings thing", () => {
	it("is seeded in Pi with the defaults in effect", async () => {
		await k.host.root(async (ctx) => {
			await seeded(ctx);
			assert.deepEqual(await settingsAt(k.pi, ctx), DEFAULTS);
		}, context);
	});

	it("is set through Edit and read back at the place it applies", async () => {
		const ann = await k.person("Ann");
		const thing = await k.host.root((ctx) => seeded(ctx), context);
		await k.holding(ann, k.pi, thing, async (ref, ctx) => {
			await ref.set!({ sidecar: "", polish: true, polishModel: "gemini-test", keyEnv: "OTHER_KEY" }, ctx);
			await until(ref.polish!, (on) => on === true, within("the polish switch", ctx));
			assert.equal(withTicks(ref, "read")?.sidecar.value, "");
		});
		await k.host.root(async (ctx) => {
			const settings = await settingsAt(k.pi, ctx);
			assert.equal(settings.sidecar, "");
			assert.equal(settings.polish, true);
			assert.equal(settings.polishModel, "gemini-test");
			assert.equal(settings.keyEnv, "OTHER_KEY");
			// A partial change keeps the rest.
			assert.equal(settings.prompt, DEFAULTS.prompt);
		}, context);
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

	it("applies the seeded settings at a place below Pi, and a nearer one over them", async () => {
		const place = await k.workspace(ids.session("s1"));
		await k.host.root(async (ctx) => {
			await seeded(ctx);
			assert.deepEqual(await settingsAt(place, ctx), DEFAULTS);
		}, context);
		await k.thingIn(place, "Voice input", { polish: true, sidecar: "127.0.0.1:9999" });
		await k.host.root(async (ctx) => {
			const nearer = await settingsAt(place, ctx);
			assert.equal(nearer.polish, true);
			assert.equal(nearer.sidecar, "127.0.0.1:9999");
			// Pi's own is unchanged.
			assert.equal((await settingsAt(k.pi, ctx)).polish, false);
		}, context);
	});
});
