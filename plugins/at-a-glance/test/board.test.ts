// The board thing the app redirects into: the plugin seeds one fixed thing in Pi when its kind registers, so the
// redirect has a target without anyone making one. A server test, since the seed is the things layer's work.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type Ctx, type PiRoamPrincipal, type ThingId, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { AtAGlanceBoard } from "../contract.ts";
import { atAGlancePlugin } from "../plugin.ts";
import atAGlanceServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof AtAGlanceBoard>;
beforeEach(async () => {
	k = await kindServer({ name: atAGlancePlugin.name, root: ROOT, server: atAGlanceServer }, AtAGlanceBoard, context);
});
afterEach(() => k.close());

describe("the at-a-glance board thing", () => {
	it("is seeded in Pi and a person present there is let in on it", async () => {
		const ann = await k.person("Ann");
		const thing = await k.host.root(async (ctx: Ctx<PiRoamPrincipal>) => {
			const one = await ctx.get(OneThing, { kind: AtAGlanceBoard.name });
			await until(one.thing, (value) => value !== "", within("the seeded board", ctx));
			return one.thing.value as ThingId;
		}, context);
		assert.notEqual(thing, "" as ThingId);
		const granted = await k.granted(ann, k.pi, thing);
		assert.ok(granted.includes("read"), `expected read granted, got: ${granted.join(", ")}`);
		await k.holding(ann, k.pi, thing, async (_ref, ctx) => {
			const listed = await ctx.get(ThingsList, { workspace: k.pi, kind: AtAGlanceBoard.name, from: "" });
			const list = await listed.list.watch(ctx);
			const row = list.value.rows.find((one) => one.thing === thing);
			await list.stop();
			assert.notEqual(row, undefined, "the seeded board is listed for a person present in Pi");
			assert.equal(row?.name, "At a glance");
		});
	});
});
