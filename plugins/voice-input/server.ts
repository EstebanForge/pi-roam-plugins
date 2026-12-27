// The voice input plugin on the server: the settings thing (values per thing, seeded in Pi and overridable) and the
// sidecar relay (probe, transcribe) plus the polish pass. The browser never talks to the sidecar: it is loopback-only
// on the Pi's machine, and a phone reaches it through these routes. Every route is for a signed-in person (Chord
// refuses anonymous requests already; a bearer or a worker is refused here) and names the workspace whose settings
// apply (`?workspace=`).

import {
	type Ctx,
	checkValue,
	contribute,
	defineFacet,
	idOf,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	ThingsList,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, thingServer } from "@earendil-works/pi-roam/v1/server";
import { apiKeyFor, DEFAULTS, polishAvailable } from "./config.ts";
import { SETTINGS_KEYS, VoiceInputSettings, VoiceInputSettingsKind } from "./contract.ts";
import { concatBytes } from "./lib/audio.ts";
import { polishText } from "./lib/polish.ts";
import { MAX_CLIP_BYTES, sidecarHealthy, transcribeAt } from "./lib/sidecar.ts";
import { POLISH_PATH, PROBE_PATH, TRANSCRIBE_PATH } from "./own.ts";
import { voiceInputPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = voiceInputPlugin.thingValue(VoiceInputSettingsKind, "values", {
	version: 1,
	schema: VoiceInputSettings,
	empty: DEFAULTS,
});

function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

export default defineFacet((host) => {
	thingServer(host, VoiceInputSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			const fields: Record<string, unknown> = {};
			for (const key of SETTINGS_KEYS) fields[key] = () => self.derive([stored], ([s]) => s[key]);
			return {
				...fields,
				set: async (change, ctx) => {
					await value.update((now) => ({ ...now, ...defined(change) }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await SettingsValue.start(thing, { ...DEFAULTS, ...defined(input) }, ctx);
		},
	});
	contribute(host, voiceInputPlugin.id("routes"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${PROBE_PATH}`]: { handler: probe },
				[`POST ${TRANSCRIBE_PATH}`]: { handler: transcribe },
				[`POST ${POLISH_PATH}`]: { handler: polish },
			},
		});
	});
});

/** The workspace the request names, or undefined for a missing or malformed one. */
function workspaceOf(request: HttpRequest): WorkspaceId | undefined {
	const asked = request.query.get("workspace");
	if (asked === null || checkValue(WorkspaceId, asked) !== undefined) return undefined;
	return asked as WorkspaceId;
}

/**
 * The settings in effect at `workspace` for the person the request is signed in as: the nearest settings thing not
 * hidden on the way from Pi down (an override kind: the nearest applies), read with Read. The defaults when none
 * applies or the person may not read it.
 */
export async function settingsAt(workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>): Promise<VoiceInputSettings> {
	const listed = await ctx.get(ThingsList, { workspace, kind: VoiceInputSettingsKind.name, from: "" });
	const list = await listed.list.watch(ctx);
	const nearest = list.value.rows.findLast((row) => !row.hidden);
	await list.stop();
	if (nearest === undefined) return DEFAULTS;
	const thing = idOf(VoiceInputSettingsKind, nearest);
	if (thing === undefined) return DEFAULTS;
	let ref: Reference<typeof VoiceInputSettingsKind.contract>;
	try {
		ref = await ctx.get(VoiceInputSettingsKind.contract, { workspace, thing });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return DEFAULTS;
		throw error;
	}
	const read = withTicks(ref, "read");
	if (read === undefined) return DEFAULTS;
	return {
		sidecar: read.sidecar.value,
		polish: read.polish.value,
		polishModel: read.polishModel.value,
		keyEnv: read.keyEnv.value,
		prompt: read.prompt.value,
	};
}

async function effectiveSettings(
	request: HttpRequest,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<VoiceInputSettings | undefined> {
	const workspace = workspaceOf(request);
	if (workspace === undefined) return undefined;
	return settingsAt(workspace, ctx);
}

/** GET probe: whether a sidecar is configured, whether it answers, and whether the polish pass is on. */
export async function probe(request: HttpRequest, ctx: Ctx, settings?: VoiceInputSettings): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const effective = settings ?? (await effectiveSettings(request, ctx as Ctx<PiRoamPrincipal>));
	if (effective === undefined) return { kind: "error", status: 400 };
	const sidecar = effective.sidecar.trim();
	const configured = sidecar !== "";
	const healthy = configured && (await sidecarHealthy(sidecar));
	return { kind: "json", value: { configured, healthy, enhance: polishAvailable(effective) } };
}

/** POST transcribe: the WAV body relayed to the sidecar's /transcribe; {"text"} back. */
export async function transcribe(request: HttpRequest, ctx: Ctx, settings?: VoiceInputSettings): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const effective = settings ?? (await effectiveSettings(request, ctx as Ctx<PiRoamPrincipal>));
	if (effective === undefined) return { kind: "error", status: 400 };
	const addr = effective.sidecar.trim();
	if (addr === "") return { kind: "error", status: 404 };
	const wav = await readBody(request, MAX_CLIP_BYTES);
	if (wav.length === 0) return { kind: "error", status: 400 };
	let answer: Awaited<ReturnType<typeof transcribeAt>>;
	try {
		answer = await transcribeAt(addr, wav, ctx.abortSignal);
	} catch {
		return { kind: "error", status: 502 };
	}
	if (answer.kind === "error") return { kind: "error", status: answer.status };
	return { kind: "json", value: { text: answer.text } };
}

/** POST polish: {"text"} cleaned up by the configured model; {"text"} back. 404 when the pass is off. */
export async function polish(
	request: HttpRequest,
	ctx: Ctx,
	settings?: VoiceInputSettings,
	run: typeof polishText = polishText,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const effective = settings ?? (await effectiveSettings(request, ctx as Ctx<PiRoamPrincipal>));
	if (effective === undefined) return { kind: "error", status: 400 };
	const apiKey = apiKeyFor(effective);
	if (!effective.polish || apiKey === "" || effective.prompt.trim() === "") return { kind: "error", status: 404 };
	const body = (await request.json(1 << 20)) as { text?: unknown } | null;
	const text = typeof body?.text === "string" ? body.text.trim() : "";
	if (text === "") return { kind: "error", status: 400 };
	try {
		const polished = await run({
			text,
			model: effective.polishModel,
			apiKey,
			prompt: effective.prompt,
			signal: ctx.abortSignal,
		});
		return { kind: "json", value: { text: polished } };
	} catch {
		return { kind: "error", status: 502 };
	}
}

async function readBody(request: HttpRequest, limit: number): Promise<Uint8Array> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of request.body(limit)) {
		chunks.push(chunk);
		size += chunk.length;
	}
	return concatBytes(chunks, size);
}
