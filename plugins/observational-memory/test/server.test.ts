// Settings server validation + ObservationalMemory worker remote contract tests:
// integer schema enforcement, target <= cap invariant, viewer read-only grant,
// and live worker remote admission / cold-ready / consolidate reasons / settingsRevision.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	sessionOf,
	type ThingId,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { OneThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	type KindServer,
	kindServer,
	owner,
	person,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { DEFAULTS } from "../config.ts";
import { ObservationalMemory, ObservationalSettingsKind } from "../contract.ts";
import { observationalPlugin } from "../plugin.ts";
import observationalServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

async function seededSettings(ctx: Ctx<PiRoamPrincipal>): Promise<ThingId> {
	const one = await ctx.get(OneThing, { kind: ObservationalSettingsKind.name });
	await until(one.thing, (thing) => thing !== "", within("seeded settings", ctx));
	return one.thing.value as ThingId;
}

describe("observational memory settings server", () => {
	let k: KindServer<typeof ObservationalSettingsKind> | undefined;
	afterEach(async () => {
		await k?.close();
		k = undefined;
	});

	it("seeds defaults, enforces integer bounds and target <= cap, and restricts viewers to read", async () => {
		k = await kindServer(
			{ name: observationalPlugin.name, root: ROOT, server: observationalServer },
			ObservationalSettingsKind,
			context,
		);
		const ann = await k.person("Ann");
		const bob = await k.person("Bob");
		const thing = await k.host.root((ctx) => seededSettings(ctx), context);

		await k.holding(ann, k.pi, thing, async (ref, ctx) => {
			assert.equal(withTicks(ref, "read")?.observeAfterTokens.value, DEFAULTS.observeAfterTokens);
			assert.equal(withTicks(ref, "read")?.passive.value, false);

			// Valid integer update succeeds.
			await ref.set!({ observationsPoolMaxTokens: 15_000, observationsPoolTargetTokens: 10_000, passive: true }, ctx);
			await until(ref.passive!, (value) => value === true, within("passive enabled", ctx));
			assert.equal(withTicks(ref, "read")?.observationsPoolMaxTokens.value, 15_000);

			// Fractional value is rejected by int() schema.
			await assert.rejects(() => ref.set!({ observeAfterTokens: 1234.5 }, ctx));

			// Target exceeding cap is rejected by server invariant.
			await assert.rejects(
				() => ref.set!({ observationsPoolTargetTokens: 20_000 }, ctx),
				/observationsPoolTargetTokens.*must not exceed/,
			);
		});

		// Viewer gets Read and no Edit.
		await k.role(k.pi, thing, { kind: "person", person: bob.person }, "viewer");
		await k.holding(bob, k.pi, thing, async (ref) => {
			assert.equal(ref.set, undefined);
			assert.notEqual(withTicks(ref, "read"), undefined);
		});
	});
});

describe("observational memory worker remote", () => {
	let server: Awaited<ReturnType<typeof testServer>> | undefined;
	afterEach(async () => {
		await server?.close(context);
		server = undefined;
	});

	it("enforces session permissions, waits for ready settings (respecting passive), updates settingsRevision, and returns consolidate reasons", async () => {
		server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		const me = await owner(server, context);
		const byOwner = { kind: "person", person: me.person } as const;

		const pi = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			return things.pi({}, ctx);
		}, context);

		// Turn passive ON in settings BEFORE opening the session to test cold-worker readiness (H1 / N2).
		const settingsThing = await server.host.root((ctx) => seededSettings(ctx), context);
		await server.host.root(
			async (ctx) => {
				const ref = await ctx.get(ObservationalSettingsKind.contract, { workspace: pi, thing: settingsThing });
				await withTicks(ref, "edit")!.set({ passive: true }, ctx);
			},
			context,
			{ principal: me },
		);

		const sessionWorkspace = await server.host.root(
			async (ctx) => {
				const things = await ctx.get(Things, {});
				const provider = await testModelProvider(
					server!,
					{
						workspace: pi,
						by: me,
						script: [JSON.stringify({ observations: [], reflections: [] })],
					},
					context,
				);
				const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
				return (
					await makeWorkspace(
						things,
						SessionWorkspace,
						{ workspace: pi, name: "Memory remote test", input: { model }, by: byOwner },
						ctx,
					)
				).workspace;
			},
			context,
			{ principal: me },
		);
		const session = sessionOf(sessionWorkspace);

		// Grant reader Viewer access only on the session.
		const reader = await person(server, { name: "Reader", in: [sessionWorkspace], role: "viewer" }, context);

		// 1. Cold worker with passive=true: status reports passive=true and consolidate returns reason="passive" (never spawns a task).
		await server.host.root(
			async (ctx) => {
				const remote = await ctx.get(ObservationalMemory, { session });
				const read = withTicks(remote, "read");
				const send = withTicks(remote, "send");
				assert.ok(read !== undefined && send !== undefined);

				const status = await read.status({ conversation: ROOT_CONVERSATION, includeEntries: false }, ctx);
				assert.equal(status.passive, true, "cold worker must wait for ready() so passive setting is honored");
				assert.equal(status.subagent, false);

				const passiveRes = await send.consolidate({ conversation: ROOT_CONVERSATION }, ctx);
				assert.deepEqual(passiveRes, { started: false, reason: "passive" });

				// Unknown conversation is rejected.
				await assert.rejects(() => read.status({ conversation: "c_nonexistent" as never }, ctx));
			},
			context,
			{ principal: me },
		);

		// 2. Read-only viewer gets `read` but NOT `send` (no consolidate).
		await server.host.root(
			async (ctx) => {
				const remote = await ctx.get(ObservationalMemory, { session });
				assert.notEqual(withTicks(remote, "read"), undefined);
				assert.equal(withTicks(remote, "send"), undefined, "viewer must not receive send/consolidate grant");
			},
			context,
			{ principal: reader },
		);

		// 3. Switching passive OFF bumps live settingsRevision; empty conversation returns nothing_pending;
		// after one user message (well below 10k threshold), Run now forces consolidation and returns started!
		await server.host.root(
			async (ctx) => {
				const remote = await ctx.get(ObservationalMemory, { session });
				const read = withTicks(remote, "read")!;
				const send = withTicks(remote, "send")!;
				const revBefore = read.settingsRevision.value;

				const settingsRef = await ctx.get(ObservationalSettingsKind.contract, {
					workspace: pi,
					thing: settingsThing,
				});
				await withTicks(settingsRef, "edit")!.set({ passive: false }, ctx);
				await until(
					read.settingsRevision,
					(value) => value > revBefore,
					within("settingsRevision update", ctx),
				);

				const emptyRes = await send.consolidate({ conversation: ROOT_CONVERSATION }, ctx);
				assert.deepEqual(emptyRes, { started: false, reason: "nothing_pending" });
			},
			context,
			{ principal: me },
		);

		// Send one short message (well below 10,000 observeAfterTokens) via server-side SessionControl.
		await server.host.root(async (ctx) => {
			const control = await ctx.get(SessionControl, { session });
			await control.send(
				{
					text: "Remember that our production region is eu-central-1.",
					author: { kind: "person", person: me.person, name: "Owner" },
					requestId: "req-1",
					whenBusy: "followUp",
				},
				ctx,
			);
			while ((await control.answer({}, ctx)).state === "working") {
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
		}, context);

		// Run now forces consolidation even below threshold and returns started; wait for completion so coverage advances!
		await server.host.root(
			async (ctx) => {
				const remote = await ctx.get(ObservationalMemory, { session });
				const read = withTicks(remote, "read")!;
				const send = withTicks(remote, "send")!;
				const startedRes = await send.consolidate({ conversation: ROOT_CONVERSATION }, ctx);
				assert.deepEqual(startedRes, { started: true, reason: "started" });

				for (let i = 0; i < 60; i++) {
					const st = await read.status({ conversation: ROOT_CONVERSATION, includeEntries: false }, ctx);
					if (!st.consolidating && st.observationCoverage > 0) break;
					await new Promise((resolve) => setTimeout(resolve, 25));
				}
				const doneStatus = await read.status({ conversation: ROOT_CONVERSATION, includeEntries: false }, ctx);
				assert.ok(doneStatus.observationCoverage > 0, "forced consolidation should observe and advance coverage");
			},
			context,
			{ principal: me },
		);
	});
});
