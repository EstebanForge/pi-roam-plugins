// The voice input plugin on the server: the settings thing (values per thing, seeded in Pi and overridable), the
// speech server as the plugin's own process (or an address), the Gemini key in Pi's Secrets with the environment as its
// fallback, and the routes. The server generation's speech runtime lives here and is handed to the services and the
// routes; the route handlers live in routes.ts.

import {
	allow,
	constant,
	contribute,
	defineFacet,
	deny,
	type PiRoamPrincipal,
	type Self,
} from "@earendil-works/pi-roam/v1";
import { Preferences } from "@earendil-works/pi-roam/v1/server/preferences";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { Http, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { DEFAULTS } from "./config.ts";
import {
	PausePreference,
	PolishPreference,
	PolishWhenPreference,
	PromptPreference,
	VoiceInputSettings,
	VoiceInputSettingsKind,
	VoiceModel,
} from "./contract.ts";
import { Keys, serveKeys } from "./keys.ts";
import { MODEL_BYTES } from "./lib/models.ts";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";
import { VoiceRuntime } from "./lib/runtime.ts";
import { LOG_PATH, POLISH_PATH, PROBE_PATH, TRANSCRIBE_PATH } from "./own.ts";
import { voiceInputPlugin } from "./plugin.ts";
import { createVoiceRoutes } from "./routes.ts";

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

/** Held from the server's start: owns the process's lifetime (self.open), ended with the facet. */
const SpeechProcess = voiceInputPlugin.local("process", { version: 1, params: {}, members: {} });

function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

type RegistrySelf = Pick<Self<PiRoamPrincipal>, "registry">;

export default defineFacet((host, self) => {
	self.contribute(Preferences, [PolishPreference, PolishWhenPreference, PausePreference, PromptPreference]);

	// One runtime per server generation: the services and routes share it through this closure, never module globals.
	let runtime: VoiceRuntime | undefined;
	const runtimeOf = (s: RegistrySelf): VoiceRuntime => {
		if (runtime === undefined) {
			const server = s.registry(ServerRuntime).value;
			let pluginDir: string | undefined;
			try {
				pluginDir = server.plugins.rows().byName(voiceInputPlugin.name)?.dir;
			} catch {
				pluginDir = undefined;
			}
			runtime = new VoiceRuntime({ cacheDir: server.cacheDir, home: server.home, pluginDir });
		}
		return runtime;
	};

	host.serve(SpeechProcess, (_params, self) => {
		const rt = runtimeOf(self);
		self.open(
			async () => rt.openOwn(),
			async (process) => {
				await rt.closeOwn(process);
			},
		);
		return {};
	});
	contribute(host, voiceInputPlugin.id("process-held"), (s) => {
		s.get(SpeechProcess, {});
	});
	host.serve(
		VoiceModel,
		(_params, _principal, _admitted, self) => {
			const rt = runtimeOf(self);
			const status = self.writable("missing");
			const done = self.writable(0);
			const total = self.writable(MODEL_BYTES);
			const problem = self.writable("");
			const sync = () => {
				const state = rt.modelState();
				try {
					status.set(state.status);
					done.set(state.done);
					total.set(state.total);
					problem.set(state.problem);
				} catch {
					// This attempt ended while the download went on: the next attempt's listener updates its own page.
				}
			};
			// One listener per attempt, removed when the attempt ends; the download itself lives in the runtime.
			self.open(
				async () => rt.subscribeModel(sync),
				async (unsubscribe) => {
					unsubscribe();
				},
			);
			sync();
			return {
				status: self.derive([status], ([value]) => value),
				done: self.derive([done], ([value]) => value),
				total: self.derive([total], ([value]) => value),
				problem: self.derive([problem], ([value]) => value),
				download: async () => {
					rt.downloadModel();
					sync();
					return null;
				},
				remove: async () => {
					await rt.removeModel();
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
			const keys = self.get(Keys, {});
			return {
				sidecar: () => self.derive([stored], ([s]) => s.sidecar),
				polishModel: () => self.derive([stored], ([s]) => s.polishModel),
				keyEnv: () => self.derive([stored], ([s]) => s.keyEnv),
				own: () => self.derive([stored], ([s]) => s.own),
				binary: () => self.derive([stored], ([s]) => s.binary),
				modelDir: () => self.derive([stored], ([s]) => s.modelDir),
				keySet: () => self.derive([stored], ([s]) => s.keySet),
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
		const routes = createVoiceRoutes(runtimeOf(s));
		s.contribute(Http, {
			routes: {
				[`GET ${PROBE_PATH}`]: { handler: routes.probe },
				[`POST ${TRANSCRIBE_PATH}`]: { handler: routes.transcribe },
				[`POST ${POLISH_PATH}`]: { handler: routes.polish },
				[`POST ${LOG_PATH}`]: { handler: routes.log },
			},
		});
	});
});
