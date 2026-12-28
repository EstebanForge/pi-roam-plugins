// The voice input plugin on the server: the settings thing (values per thing, seeded in Pi and overridable), the
// speech server as the plugin's own process (or an address), the Gemini key in Pi's Secrets with the environment as its
// fallback, and the routes: probe, transcribe, polish and the page's log. The browser never talks to the speech server
// directly: it is loopback-only on the Pi's machine, and a phone reaches it through these routes. Every route is for a
// signed-in person (Chord refuses anonymous requests already; a bearer or a worker is refused here) and names the
// workspace whose settings apply (`?workspace=`).

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import {
	allow,
	type Ctx,
	checkValue,
	constant,
	contribute,
	defineFacet,
	deny,
	type FacetHost,
	idOf,
	isChordError,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	type Reference,
	str,
	ThingId,
	ThingsList,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import {
	Http,
	type HttpRequest,
	type HttpResponse,
	ServerRuntime,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { DEFAULTS, envKeyFor } from "./config.ts";
import {
	PausePreference,
	PolishPreference,
	PolishWhenPreference,
	PromptPreference,
	SETTINGS_KEYS,
	VoiceInputSettings,
	VoiceInputSettingsKind,
	VoiceModel,
} from "./contract.ts";
import { concatBytes } from "./lib/audio.ts";
import { downloadOf, executableName, fetchExecutable } from "./lib/executables.ts";
import { cacheModelDir, legacyModelDir, MODEL_BYTES, ModelDownload, modelReady } from "./lib/models.ts";
import { bundledBinary, fetchedBinary, OwnSpeech, ownBinary, ownModelDir } from "./lib/own.ts";
import { polishText } from "./lib/polish.ts";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";
import { MAX_CLIP_BYTES, sidecarHealthy, transcribeAt } from "./lib/sidecar.ts";
import { LOG_PATH, POLISH_PATH, PROBE_PATH, TRANSCRIBE_PATH } from "./own.ts";
import { voiceInputPlugin } from "./plugin.ts";

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = voiceInputPlugin.thingValue(VoiceInputSettingsKind, "values", {
	version: 3,
	schema: VoiceInputSettings,
	empty: DEFAULTS,
	migrate: (old) => {
		const was = (typeof old === "object" && old !== null ? old : {}) as Record<string, unknown>;
		return {
			...DEFAULTS,
			sidecar: typeof was.sidecar === "string" ? was.sidecar : DEFAULTS.sidecar,
			polishModel: typeof was.polishModel === "string" ? was.polishModel : DEFAULTS.polishModel,
			keyEnv: typeof was.keyEnv === "string" ? was.keyEnv : DEFAULTS.keyEnv,
			own: typeof was.own === "boolean" ? was.own : DEFAULTS.own,
			binary: typeof was.binary === "string" ? was.binary : DEFAULTS.binary,
			modelDir: typeof was.modelDir === "string" ? was.modelDir : DEFAULTS.modelDir,
			keySet: typeof was.keySet === "boolean" ? was.keySet : DEFAULTS.keySet,
		};
	},
});

/** The Gemini keys' opaque Secrets tokens, by the settings thing they belong to. Never the key itself. */
const KeysDoc = voiceInputPlugin.document("keys", {
	version: 1,
	schema: obj({ tokens: map(str()) }),
	initial: () => ({ tokens: {} }),
	persist: true,
	checkpointWhen: () => true,
});

/** Server-only reads and writes of the keys' tokens (no caller checks: the kind's ticks decide who writes). */
export const Keys = voiceInputPlugin.local("keys", {
	version: 1,
	params: {},
	members: {
		token: method(obj({ thing: ThingId }), str()),
		set: method(obj({ thing: ThingId, token: str() })),
	},
});

/** Held from the server's start: owns the process's lifetime (self.open), ended with the facet. */
const SpeechProcess = voiceInputPlugin.local("process", { version: 1, params: {}, members: {} });

/** The own speech process of this server generation. */
let own: OwnSpeech | undefined;
/** The Pi's cache folder and this plugin's folder (for the bundled speech binary), set when the model object serves. */
let cacheDir = "";
let pluginDir: string | undefined;
/** The model download of this server generation (one at a time) and the pages following its state. */
let models: ModelDownload | undefined;
let modelsDir = "";
const modelListeners = new Set<() => void>();
/** The Pi's home folder (ServerRuntime.home), set when the model object serves. */
let piHome = "";

function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

function serveKeys(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Keys, (_params, self) => {
		const doc = self.document(KeysDoc);
		return {
			token: async ({ thing }) => doc.value.tokens[thing] ?? "",
			set: async ({ thing, token }, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(doc);
					if (token === "") delete draft.tokens[thing];
					else draft.tokens[thing] = token;
					return null;
				}, ctx);
				return null;
			},
		};
	});
}

export default defineFacet((host, self) => {
	self.contribute(Preferences, [PolishPreference, PolishWhenPreference, PausePreference, PromptPreference]);
	host.serve(SpeechProcess, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		cacheDir = runtime.value.cacheDir;
		piHome = runtime.value.home;
		try {
			pluginDir = runtime.value.plugins.rows().byName(voiceInputPlugin.name)?.dir;
		} catch {
			pluginDir = undefined;
		}
		self.open(
			async () => {
				const process = new OwnSpeech((line) => console.log(`[estebanforge.voiceinput speech] ${line}`));
				own = process;
				return process;
			},
			async (process) => {
				if (own === process) own = undefined;
				await process.stop();
			},
		);
		return {};
	});
	contribute(host, voiceInputPlugin.id("process-held"), (self) => {
		self.get(SpeechProcess, {});
	});
	host.serve(
		VoiceModel,
		(_params, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			cacheDir = runtime.value.cacheDir;
			piHome = runtime.value.home;
			try {
				pluginDir = runtime.value.plugins.rows().byName(voiceInputPlugin.name)?.dir;
			} catch {
				pluginDir = undefined;
			}
			const dir = cacheModelDir(cacheDir);
			const status = self.writable("missing");
			const done = self.writable(0);
			const total = self.writable(MODEL_BYTES);
			const problem = self.writable("");
			const sync = () => {
				if (models === undefined) return;
				const state = models.state();
				try {
					status.set(state.status);
					done.set(state.done);
					total.set(state.total);
					problem.set(state.problem);
				} catch {
					// This attempt ended while the download went on: the next attempt's listener updates its own page.
				}
			};
			// One listener per attempt, removed when the attempt ends; the download itself lives on the module.
			self.open(
				async () => {
					modelListeners.add(sync);
					return sync;
				},
				async (listener) => {
					modelListeners.delete(listener);
				},
			);
			if (models === undefined || modelsDir !== dir) {
				modelsDir = dir;
				models = new ModelDownload({
					dir,
					log: (line) => console.log(`[estebanforge.voiceinput model] ${line}`),
					onChange: () => {
						for (const listener of modelListeners) listener();
					},
				});
			}
			sync();
			return {
				status: self.derive([status], ([value]) => value),
				done: self.derive([done], ([value]) => value),
				total: self.derive([total], ([value]) => value),
				problem: self.derive([problem], ([value]) => value),
				download: async () => {
					models?.start();
					sync();
					return null;
				},
				remove: async () => {
					// Stop the speech server first: its files go away under it (EBUSY on Windows).
					await own?.stop();
					own = undefined;
					await models?.remove();
					sync();
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({})
						: deny("estebanforge.voiceinput: the speech model is managed by people"),
				),
		},
	);
	serveKeys(host);
	thingServer(host, VoiceInputSettingsKind, {
		values: [SettingsValue],
		accepts: {
			1: {
				state: { polish: () => false, prompt: () => DEFAULT_POLISH_PROMPT },
				methods: {
					set: {
						args: (old: Record<string, unknown>) => {
							const { polish: _polish, prompt: _prompt, ...rest } = old;
							return rest;
						},
					},
				},
			},
			2: {
				state: { prompt: () => DEFAULT_POLISH_PROMPT },
				methods: {
					set: {
						args: (old: Record<string, unknown>) => {
							const { prompt: _prompt, ...rest } = old;
							return rest;
						},
					},
				},
			},
		},
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			const fields: Record<string, unknown> = {};
			for (const key of SETTINGS_KEYS) fields[key] = () => self.derive([stored], ([s]) => s[key]);
			const keys = self.get(Keys, {});
			return {
				...fields,
				set: async (change, ctx) => {
					const next = defined(change);
					delete (next as Record<string, unknown>).keySet;
					await value.update((now) => ({ ...now, ...next }), ctx);
					return null;
				},
				setKey: async ({ key }, ctx) => {
					const secrets = await ctx.get(Secrets, {});
					const bytes = new TextEncoder().encode(key);
					try {
						const current = await keys.token({ thing }, ctx);
						let token: string;
						if (current !== "") {
							await secrets.replace({ thing, token: current, value: bytes }, ctx);
							token = current;
						} else {
							token = await secrets.put({ thing, value: bytes }, ctx);
						}
						await keys.set({ thing, token }, ctx);
					} finally {
						bytes.fill(0);
					}
					await value.update((now) => ({ ...now, keySet: true }), ctx);
					return null;
				},
				clearKey: async (_args, ctx) => {
					const current = await keys.token({ thing }, ctx);
					if (current !== "") {
						const secrets = await ctx.get(Secrets, {});
						await secrets.remove({ thing, token: current }, ctx);
						await keys.set({ thing, token: "" }, ctx);
					}
					await value.update((now) => ({ ...now, keySet: false }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await SettingsValue.start(thing, { ...DEFAULTS, ...defined(input) }, ctx);
		},
	});
	contribute(host, voiceInputPlugin.id("routes"), (s) => {
		s.contribute(Http, {
			routes: {
				[`GET ${PROBE_PATH}`]: { handler: probe },
				[`POST ${TRANSCRIBE_PATH}`]: { handler: transcribe },
				[`POST ${POLISH_PATH}`]: { handler: polish },
				[`POST ${LOG_PATH}`]: { handler: log },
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

/** Where speech runs for `settings` now: the own process (asked to run), an address, or the browser's recognizer. */
export type SpeechState = {
	readonly mode: "own" | "service" | "speech";
	readonly setup: {
		readonly state:
			| "ready"
			| "starting"
			| "loading"
			| "nomodel"
			| "unreachable"
			| "misconfigured"
			| "failed"
			| "speech";
		readonly problem: string;
	};
	/** The loopback address to relay to ("" unless ready). */
	readonly address: string;
};

/** Where the speech server binary is: the setting, the plugin's bundled bin/, a fetched copy, PATH, or ~/Apps. */
export async function resolveBinary(setting: string): Promise<string> {
	const home = piHome !== "" ? piHome : homedir();
	const chosen = setting.trim();
	if (chosen !== "") {
		const path = ownBinary(chosen, process.env, home);
		return existsSync(path) ? path : "";
	}
	const name = executableName();
	if (name !== undefined) {
		const bundled = bundledBinary(pluginDir, name);
		if (bundled !== undefined) return bundled;
		if (cacheDir !== "") {
			const cached = fetchedBinary(cacheDir, name);
			const source = downloadOf(name);
			// fetchExecutable checks size and sha256, so a new pinned build replaces an old cached copy.
			if (source !== undefined && (await fetchExecutable(source, cached))) return cached;
			if (source === undefined && existsSync(cached)) return cached;
		}
	}
	const fallback = ownBinary("", process.env, home);
	return existsSync(fallback) ? fallback : "";
}

/** The model folder: the setting, the downloaded copy in the Pi's cache, or the legacy ~/.local/share folder. */
export function resolveModel(
	setting: string,
): { kind: "ready"; dir: string } | { kind: "missing" } | { kind: "misconfigured"; problem: string } {
	const home = piHome !== "" ? piHome : homedir();
	const chosen = setting.trim();
	if (chosen !== "") {
		const dir = ownModelDir(chosen, home);
		if (modelReady(dir)) return { kind: "ready", dir };
		return { kind: "misconfigured", problem: `model folder not found or incomplete: ${dir}` };
	}
	if (cacheDir !== "") {
		const cached = cacheModelDir(cacheDir);
		if (modelReady(cached)) return { kind: "ready", dir: cached };
	}
	const legacy = legacyModelDir(home);
	if (modelReady(legacy)) return { kind: "ready", dir: legacy };
	return { kind: "missing" };
}

export async function speechState(settings: VoiceInputSettings): Promise<SpeechState> {
	if (settings.own) {
		if (own === undefined) {
			return { mode: "own", setup: { state: "misconfigured", problem: "no process manager" }, address: "" };
		}
		const binary = await resolveBinary(settings.binary);
		if (binary === "") {
			return {
				mode: "own",
				setup: { state: "misconfigured", problem: "speech server binary not found" },
				address: "",
			};
		}
		// The server may have closed while the binary resolved.
		if (own === undefined) {
			return { mode: "own", setup: { state: "misconfigured", problem: "no process manager" }, address: "" };
		}
		const model = resolveModel(settings.modelDir);
		if (model.kind === "missing") {
			return { mode: "own", setup: { state: "nomodel", problem: "" }, address: "" };
		}
		if (model.kind === "misconfigured") {
			return { mode: "own", setup: { state: "misconfigured", problem: model.problem }, address: "" };
		}
		const state = own.ensure(binary, model.dir);
		if (state.phase === "ready") return { mode: "own", setup: { state: "ready", problem: "" }, address: state.url };
		if (state.phase === "starting" || state.phase === "off") {
			return { mode: "own", setup: { state: "starting", problem: "" }, address: "" };
		}
		if (state.phase === "loading") {
			return { mode: "own", setup: { state: "loading", problem: "" }, address: "" };
		}
		const misconfigured = state.problem.includes("not found");
		return {
			mode: "own",
			setup: { state: misconfigured ? "misconfigured" : "failed", problem: state.problem },
			address: "",
		};
	}
	const address = settings.sidecar.trim();
	if (address === "") return { mode: "speech", setup: { state: "speech", problem: "" }, address: "" };
	return { mode: "service", setup: { state: "ready", problem: "" }, address };
}

/** The Gemini key for `thing`: from Secrets when one is stored, else the configured environment variable. */
export async function keyFor(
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

/** GET probe: where speech runs, whether it is ready (and why not), and whether a polish key is there. */
export async function probe(
	request: HttpRequest,
	ctx: Ctx,
	settings?: VoiceInputSettings,
	thing?: ThingId,
): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const resolved =
		settings !== undefined ? { settings, thing } : await effective(request, ctx as Ctx<PiRoamPrincipal>);
	if (resolved === undefined) return { kind: "error", status: 400 };
	const speech = await speechState(resolved.settings);
	let state = speech.setup;
	if (speech.mode === "service" && speech.setup.state === "ready") {
		const healthy = await sidecarHealthy(speech.address);
		state = healthy ? { state: "ready", problem: "" } : { state: "unreachable", problem: speech.address };
	}
	const key = (await keyFor(resolved.thing, resolved.settings, ctx as Ctx<PiRoamPrincipal>)) !== "";
	return { kind: "json", value: { mode: speech.mode, setup: state, key } };
}

/** POST transcribe: the WAV body relayed to the speech server's /transcribe; {"text"} back. */
export async function transcribe(request: HttpRequest, ctx: Ctx, settings?: VoiceInputSettings): Promise<HttpResponse> {
	if (ctx.principal?.kind !== "person") return { kind: "error", status: 403 };
	const resolved =
		settings !== undefined ? { settings, thing: undefined } : await effective(request, ctx as Ctx<PiRoamPrincipal>);
	if (resolved === undefined) return { kind: "error", status: 400 };
	const speech = await speechState(resolved.settings);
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

/** The calling person's polish prompt (the pi-couch template when unset or blank). */
export async function promptFor(ctx: Ctx<PiRoamPrincipal>): Promise<string> {
	try {
		const prefs = await ctx.get(MyPreferences, { key: PromptPreference.name }, ctx);
		const prompt = readPreferenceValue(PromptPreference, prefs.current.value).trim();
		return prompt === "" ? DEFAULT_POLISH_PROMPT : prompt;
	} catch {
		return DEFAULT_POLISH_PROMPT;
	}
}

/** POST polish: {"text"} cleaned up by the configured model; {"text"} back. 404 when no key is there. */
export async function polish(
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

/** POST log: the page's voice diagnostics, one `[estebanforge.voiceinput …]` line each in the server's log. */
export async function log(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const principal = ctx.principal;
	if (principal?.kind !== "person") return { kind: "error", status: 403 };
	const body = (await request.json(256 * 1024)) as {
		client?: unknown;
		events?: { t?: unknown; message?: unknown }[];
	} | null;
	const client = typeof body?.client === "string" ? body.client.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16) : "";
	if (!Array.isArray(body?.events) || body.events.length > 100) {
		return { kind: "error", status: 400, message: "Expected { client, events: [{ t, message }] }" };
	}
	const who = principal.person.slice(0, 8);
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
