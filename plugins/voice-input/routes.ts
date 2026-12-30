// The voice input routes: probe, transcribe, polish and the page's log, plus the request-scoped settings and key
// resolution they use. The browser never talks to the speech server directly: it is loopback-only on the Pi's machine,
// and a phone reaches it through these routes. Every route is for a signed-in person (Chord refuses anonymous
// requests already; a bearer or a worker is refused here) and names the workspace whose settings apply
// (`?workspace=`).

import {
	checkValue,
	type Ctx,
	idOf,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	ThingId,
	ThingsList,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import type { HttpRequest, HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { DEFAULTS, envKeyFor, type VoiceInputSettings } from "./config.ts";
import { PromptPreference, VoiceInputSettingsKind } from "./contract.ts";
import { Keys } from "./keys.ts";
import { concatBytes } from "./lib/audio.ts";
import { polishText } from "./lib/polish.ts";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";
import type { VoiceRuntime } from "./lib/runtime.ts";
import { MAX_CLIP_BYTES, sidecarHealthy, transcribeAt } from "./lib/sidecar.ts";

/** The four route handlers the server facet registers in `Http`. */
export interface VoiceRoutes {
	/** GET probe: where speech runs, whether it is ready (and why not), and whether a polish key is there. */
	probe(request: HttpRequest, ctx: Ctx, settings?: VoiceInputSettings, thing?: ThingId): Promise<HttpResponse>;
	/** POST transcribe: the WAV body relayed to the speech server's /transcribe; {"text"} back. */
	transcribe(request: HttpRequest, ctx: Ctx, settings?: VoiceInputSettings): Promise<HttpResponse>;
	/** POST polish: {"text"} cleaned up by the configured model; {"text"} back. 404 when no key is there. */
	polish(
		request: HttpRequest,
		ctx: Ctx,
		settings?: VoiceInputSettings,
		run?: typeof polishText,
		key?: string,
		prompt?: string,
	): Promise<HttpResponse>;
	/** POST log: the page's voice diagnostics, one `[estebanforge.voiceinput …]` line each in the server's log. */
	log(request: HttpRequest, ctx: Ctx): Promise<HttpResponse>;
}

/** The route handlers bound to `runtime`: the speech runtime the server facet owns. */
export function createVoiceRoutes(runtime: VoiceRuntime): VoiceRoutes {
	return {
		probe: (request, ctx, settings, thing) => probe(runtime, request, ctx, settings, thing),
		transcribe: (request, ctx, settings) => transcribe(runtime, request, ctx, settings),
		polish,
		log,
	};
}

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
): Promise<{ readonly settings: VoiceInputSettings; readonly thing: ThingId | undefined }> {
	const listed = await ctx.get(ThingsList, { workspace, kind: VoiceInputSettingsKind.name, from: "" });
	const list = await listed.list.watch(ctx);
	const nearest = list.value.rows.findLast((row) => !row.hidden);
	await list.stop();
	if (nearest === undefined) return { settings: DEFAULTS, thing: undefined };
	const thing = idOf(VoiceInputSettingsKind, nearest);
	if (thing === undefined) return { settings: DEFAULTS, thing: undefined };
	let ref: Reference<typeof VoiceInputSettingsKind.contract>;
	try {
		ref = await ctx.get(VoiceInputSettingsKind.contract, { workspace, thing });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return { settings: DEFAULTS, thing: undefined };
		throw error;
	}
	const read = withTicks(ref, "read");
	if (read === undefined) return { settings: DEFAULTS, thing: undefined };
	return {
		settings: {
			sidecar: read.sidecar.value,
			polishModel: read.polishModel.value,
			keyEnv: read.keyEnv.value,
			own: read.own.value,
			binary: read.binary.value,
			modelDir: read.modelDir.value,
			keySet: read.keySet.value,
		},
		thing,
	};
}

async function effective(
	request: HttpRequest,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<{ readonly settings: VoiceInputSettings; readonly thing: ThingId | undefined } | undefined> {
	const workspace = workspaceOf(request);
	if (workspace === undefined) return undefined;
	return settingsAt(workspace, ctx);
}

/** The Gemini key for `thing`: from Secrets when one is stored, else the configured environment variable. */
async function keyFor(
	thing: ThingId | undefined,
	settings: VoiceInputSettings,
	ctx: Ctx<PiRoamPrincipal>,
	env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<string> {
	if (thing !== undefined) {
		const keys = await ctx.get(Keys, {});
		const token = await keys.token({ thing }, ctx);
		if (token !== "") {
			const secrets = await ctx.get(Secrets, {});
			return withSecret(secrets, { thing, token }, (bytes) => new TextDecoder().decode(bytes).trim(), ctx);
		}
	}
	return envKeyFor(settings, env);
}

/** The calling person's polish prompt (the pi-couch template when unset or blank). */
async function promptFor(ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	try {
		const prefs = await ctx.get(MyPreferences, { key: PromptPreference.name });
		const prompt = readPreferenceValue(PromptPreference, prefs.current.value).trim();
		return prompt === "" ? DEFAULT_POLISH_PROMPT : prompt;
	} catch {
		return DEFAULT_POLISH_PROMPT;
	}
}

async function probe(
	runtime: VoiceRuntime,
	request: HttpRequest,
	ctx: Ctx,
	settings?: VoiceInputSettings,
	thing?: ThingId,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const resolved =
		settings !== undefined ? { settings, thing } : await effective(request, ctx as Ctx<PiRoamPrincipal>);
	if (resolved === undefined) return { kind: "error", status: 400 };
	const speech = await runtime.speechState(resolved.settings);
	let state = speech.setup;
	if (speech.mode === "service" && speech.setup.state === "ready") {
		const healthy = await sidecarHealthy(speech.address);
		state = healthy ? { state: "ready", problem: "" } : { state: "unreachable", problem: speech.address };
	}
	const key = (await keyFor(resolved.thing, resolved.settings, ctx as Ctx<PiRoamPrincipal>)) !== "";
	return { kind: "json", value: { mode: speech.mode, setup: state, key } };
}

async function transcribe(
	runtime: VoiceRuntime,
	request: HttpRequest,
	ctx: Ctx,
	settings?: VoiceInputSettings,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const resolved =
		settings !== undefined ? { settings, thing: undefined } : await effective(request, ctx as Ctx<PiRoamPrincipal>);
	if (resolved === undefined) return { kind: "error", status: 400 };
	const speech = await runtime.speechState(resolved.settings);
	if (speech.mode === "speech") return { kind: "error", status: 404 };
	if (speech.setup.state !== "ready" || speech.address === "") {
		return {
			kind: "error",
			status: 503,
			message: `speech server ${speech.setup.state}${speech.setup.problem === "" ? "" : `: ${speech.setup.problem}`}`,
		};
	}
	const wav = await readBody(request, MAX_CLIP_BYTES);
	if (wav.length === 0) return { kind: "error", status: 400 };
	let answer: Awaited<ReturnType<typeof transcribeAt>>;
	try {
		answer = await transcribeAt(speech.address, wav, ctx.abortSignal);
	} catch {
		return { kind: "error", status: 502 };
	}
	if (answer.kind === "error") return { kind: "error", status: answer.status };
	return { kind: "json", value: { text: answer.text } };
}

async function polish(
	request: HttpRequest,
	ctx: Ctx,
	settings?: VoiceInputSettings,
	run: typeof polishText = polishText,
	key?: string,
	prompt?: string,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const resolved =
		settings !== undefined ? { settings, thing: undefined } : await effective(request, ctx as Ctx<PiRoamPrincipal>);
	if (resolved === undefined) return { kind: "error", status: 400 };
	const apiKey = key ?? (await keyFor(resolved.thing, resolved.settings, ctx as Ctx<PiRoamPrincipal>));
	if (apiKey === "") return { kind: "error", status: 404 };
	const body = (await request.json(1 << 20)) as { text?: unknown } | null;
	const text = typeof body?.text === "string" ? body.text.trim() : "";
	if (text === "") return { kind: "error", status: 400 };
	try {
		const polished = await run({
			text,
			model: resolved.settings.polishModel,
			apiKey,
			prompt: prompt ?? (await promptFor(ctx as Ctx<PiRoamPrincipal>)),
			signal: ctx.abortSignal,
		});
		return { kind: "json", value: { text: polished } };
	} catch {
		return { kind: "error", status: 502 };
	}
}

async function log(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const principal = ctx.principal;
	if (principal === undefined || principal.kind !== "person") return { kind: "error", status: 403 };
	const body = (await request.json(256 * 1024)) as {
		client?: unknown;
		events?: { t?: unknown; message?: unknown }[];
	} | null;
	const client = typeof body?.client === "string" ? body.client.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16) : "";
	if (!Array.isArray(body?.events) || body.events.length > 100) {
		return { kind: "error", status: 400, message: "Expected { client, events: [{ t, message }] }" };
	}
	const who = String(principal.person).slice(0, 8);
	for (const { t, message } of body.events) {
		if (typeof t !== "number" || typeof message !== "string") continue;
		const at = Number.isFinite(t) ? new Date(t).toISOString().slice(11, 23) : "?";
		console.log(`[estebanforge.voiceinput ${who} ${client}] ${at} ${message.slice(0, 400).replace(/\p{Cc}/gu, " ")}`);
	}
	return { kind: "json", value: {} };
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
