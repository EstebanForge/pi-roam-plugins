// The quotas plugin on the server: the settings thing (values per thing, seeded in Pi and overridable), the quota
// service with its 10-minute cached snapshot, and the state route the page reads. Every route is for a signed-in
// person and names the workspace whose settings apply (`?workspace=`).

import {
	type Ctx,
	checkValue,
	contribute,
	defineFacet,
	idOf,
	invalid,
	isChordError,
	type JsonValue,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	withTicks,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, thingServer } from "@earendil-works/pi-roam/v1/server";
import { QuotasSettings, QuotasSettingsKind, type SomeSettings } from "./contract.ts";
import { STATE_PATH, SYSTEM_PATH } from "./own.ts";
import { applySettings, cleanEnabled, cleanOrder, DEFAULT_SETTINGS, unknownIds } from "./lib/settings.ts";
import { QuotaService } from "./lib/service.ts";
import { systemMetricsSampler } from "./lib/system-sampler.ts";
import { SUPPORTED_PROVIDERS, type QuotasStateResponse } from "./lib/types.ts";
import { quotasPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, each change in the value's
 * transaction, retired with its thing by the base. */
const SettingsValue = quotasPlugin.thingValue(QuotasSettingsKind, "values", {
	version: 1,
	schema: QuotasSettings,
	empty: DEFAULT_SETTINGS,
});

let service: QuotaService | undefined;

function quotaService(): QuotaService {
	service ??= new QuotaService();
	return service;
}

export default defineFacet((host) => {
	thingServer(host, QuotasSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				enabled: () => self.derive([stored], ([s]) => s.enabled),
				order: () => self.derive([stored], ([s]) => s.order),
				set: async (change: SomeSettings, ctx) => {
					const unknown = unknownIds(change.enabled ?? [], change.order ?? []);
					if (unknown.length > 0) throw invalid("args", `unknown provider: ${unknown[0]}`);
					await value.update((current) => applySettings(current, change), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			const unknown = unknownIds(input.enabled ?? [], input.order ?? []);
			if (unknown.length > 0) throw invalid("args", `unknown provider: ${unknown[0]}`);
			if (input.enabled === undefined && input.order === undefined) return;
			await SettingsValue.start(thing, applySettings(DEFAULT_SETTINGS, input), ctx);
		},
	});
	contribute(host, quotasPlugin.id("routes"), (s) => {
		s.contribute(Http, {
			routes: {
				[`GET ${STATE_PATH}`]: { handler: stateRoute },
				[`GET ${SYSTEM_PATH}`]: { handler: systemMetricsRoute },
			},
		});
	});
});

/** The workspace the request names, or undefined for a missing one. */
function workspaceOf(request: HttpRequest): WorkspaceId | undefined {
	const asked = request.query.get("workspace");
	if (asked === null || checkValue(WorkspaceId, asked) !== undefined) return undefined;
	return asked as WorkspaceId;
}

/** The settings in effect at `workspace` and the thing they come from (undefined: the defaults, no thing). */
export async function settingsAt(
	workspace: WorkspaceId,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly settings: QuotasSettings; readonly thing: string | undefined }> {
	const listed = await ctx.get(ThingsList, { workspace, kind: QuotasSettingsKind.name, from: "" });
	const list = await listed.list.watch(ctx);
	const nearest = list.value.rows.findLast((row) => !row.hidden);
	await list.stop();
	if (nearest === undefined) return { settings: DEFAULT_SETTINGS, thing: undefined };
	const thing = idOf(QuotasSettingsKind, nearest);
	if (thing === undefined) return { settings: DEFAULT_SETTINGS, thing: undefined };
	let ref: Reference<typeof QuotasSettingsKind.contract>;
	try {
		ref = await ctx.get(QuotasSettingsKind.contract, { workspace, thing });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return { settings: DEFAULT_SETTINGS, thing: undefined };
		throw error;
	}
	const read = withTicks(ref, "read");
	if (read === undefined) return { settings: DEFAULT_SETTINGS, thing: undefined };
	return {
		settings: { enabled: cleanEnabled(read.enabled.value), order: cleanOrder(read.order.value) },
		thing,
	};
}

/** GET state: the effective settings, the settings thing's id and the cached snapshot for the enabled providers. */
export async function stateRoute(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const workspace = workspaceOf(request);
	if (workspace === undefined) return { kind: "error", status: 400 };
	const resolved = await settingsAt(workspace, ctx as Ctx<PiRoamPrincipal>);
	const snapshot = await quotaService().get(resolved.settings.enabled);
	const state: QuotasStateResponse = {
		providers: SUPPORTED_PROVIDERS,
		enabled: resolved.settings.enabled,
		order: resolved.settings.order,
		thing: resolved.thing ?? null,
		snapshot,
	};
	return { kind: "json", value: state as unknown as JsonValue };
}

/** GET system-metrics: one CPU/RAM sample of the Pi's machine, no-store; 503 when the platform has no sampler. */
export async function systemMetricsRoute(_request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const headers = { "Cache-Control": "no-store" };
	const sampler = systemMetricsSampler();
	if (sampler === undefined) return { kind: "json", status: 503, headers, value: { error: "unavailable" } };
	try {
		const sample = await sampler();
		return { kind: "json", headers, value: sample as unknown as JsonValue };
	} catch {
		return { kind: "json", status: 503, headers, value: { error: "unavailable" } };
	}
}
