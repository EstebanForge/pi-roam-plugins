// Voice input's names, as data every facet imports:
//
// - the settings thing (`estebanforge.voiceinput.settings`): seeded in Pi, overridable per place. Where the speech
//   server runs (the plugin's own process, or an address), the polish model and prompt and the API key's environment
//   variable fallback. The Gemini key itself lives in Pi's Secrets (its opaque token in the plugin's `keys` document),
//   never in the thing's state.
// - the person's preferences: polish on or off, and the pause that ends an utterance.
// - `VoiceMode` (on a session's worker): a person's voice mode in one conversation, which turns the prompt section on
//   (short spoken answers) for whoever may send there.
// - the routes: probe, transcribe, polish, log.

import {
	admin,
	bool,
	editor,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";
import { messages } from "./messages.ts";
import { voiceInputPlugin } from "./plugin.ts";

/** Version 1: the address, polish on/off, model, env var and prompt. Kept as the base of the migration. */
export const SETTINGS_FIELDS_V1 = {
	sidecar: str({ max: 300 }),
	polish: bool(),
	polishModel: str({ max: 200 }),
	keyEnv: str({ max: 100 }),
	prompt: str({ max: 4000 }),
};

const SomeFieldsV1 = Object.fromEntries(
	Object.entries(SETTINGS_FIELDS_V1).map(([key, schema]) => [key, opt(schema)]),
) as unknown as typeof SETTINGS_FIELDS_V1;
export const SomeSettingsV1 = obj(SomeFieldsV1);

export const VoiceInputSettingsV1 = voiceInputPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: SETTINGS_FIELDS_V1,
	methods: {
		set: method(SomeSettingsV1),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: ["sidecar", "polish", "polishModel", "keyEnv", "prompt"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettingsV1,
	seed: { name: "Voice input", input: {} },
});

/** Version 2: where the speech server runs (the plugin's own process or an address), the key in Secrets. */
const SETTINGS_FIELDS_V2 = {
	sidecar: str({ max: 300 }),
	polishModel: str({ max: 200 }),
	keyEnv: str({ max: 100 }),
	prompt: str({ max: 4000 }),
	own: bool({ default: true }),
	binary: str({ max: 500, default: "" }),
	modelDir: str({ max: 500, default: "" }),
	keySet: bool({ default: false }),
};
const SomeFieldsV2 = Object.fromEntries(
	Object.entries(SETTINGS_FIELDS_V2).map(([key, schema]) => [key, opt(schema)]),
) as unknown as typeof SETTINGS_FIELDS_V2;
const SomeSettingsV2 = obj(SomeFieldsV2);
export const VoiceInputSettingsV2 = VoiceInputSettingsV1.evolve(
	(e) =>
		e
			.removeState("polish")
			.addState("own", bool({ default: true }))
			.addState("binary", str({ max: 500, default: "" }))
			.addState("modelDir", str({ max: 500, default: "" }))
			.addState("keySet", bool({ default: false }))
			.args("set", SomeSettingsV2)
			.addMethod("setKey", obj({ key: str({ min: 1, max: 4096 }) }), nul())
			.addMethod("clearKey", obj({}), nul())
			.changeTick("read", {
				label: messages.message("read"),
				gives: ["sidecar", "polishModel", "keyEnv", "prompt", "own", "binary", "modelDir", "keySet"],
			})
			.changeTick("edit", {
				label: messages.message("edit"),
				gives: ["read", "set", "setKey", "clearKey"],
			}),
	{ input: SomeSettingsV2 },
);

/** Version 3: the polish prompt moves to the person's preferences; the place keeps the speech server and the model. */
export const SETTINGS_FIELDS = {
	sidecar: str({ max: 300 }),
	polishModel: str({ max: 200 }),
	keyEnv: str({ max: 100 }),
	own: bool({ default: true }),
	binary: str({ max: 500, default: "" }),
	modelDir: str({ max: 500, default: "" }),
	keySet: bool({ default: false }),
};

export const VoiceInputSettings = obj(SETTINGS_FIELDS);
export type VoiceInputSettings = Static<typeof VoiceInputSettings>;

/** The settings' field names, in one place: reads, derives and the forms use this list. */
export const SETTINGS_KEYS = Object.keys(SETTINGS_FIELDS) as readonly (keyof VoiceInputSettings)[];

/** The fields a person sets: `keySet` follows the stored secret, it is never typed in. */
export const WRITABLE_KEYS = [
	"sidecar",
	"polishModel",
	"keyEnv",
	"own",
	"binary",
	"modelDir",
] as const satisfies readonly (keyof VoiceInputSettings)[];

/** Some settings: each writable field optional (a partial update, or a make's input). */
export const SomeSettings = obj({
	sidecar: opt(SETTINGS_FIELDS.sidecar),
	polishModel: opt(SETTINGS_FIELDS.polishModel),
	keyEnv: opt(SETTINGS_FIELDS.keyEnv),
	own: opt(SETTINGS_FIELDS.own),
	binary: opt(SETTINGS_FIELDS.binary),
	modelDir: opt(SETTINGS_FIELDS.modelDir),
});
export type SomeSettings = { [K in (typeof WRITABLE_KEYS)[number]]?: VoiceInputSettings[K] };

export const SETTINGS_READ = ["sidecar", "polishModel", "keyEnv", "own", "binary", "modelDir", "keySet"] as const;

export const VoiceInputSettingsKind = VoiceInputSettingsV2.evolve(
	(e) =>
		e
			.removeState("prompt")
			.args("set", SomeSettings)
			.changeTick("read", {
				label: messages.message("read"),
				gives: [...SETTINGS_READ],
			})
			.changeTick("edit", {
				label: messages.message("edit"),
				gives: ["read", "set", "setKey", "clearKey"],
			}),
	{ input: SomeSettings },
);

/** The settings' make input: every field optional. */
export const SettingsInput = SomeSettings;

/**
 * A person's voice mode in one conversation (on the session's worker): `on` is the caller's; while anyone's is on,
 * the conversation's prompt asks for short spoken answers. Send (whoever may send to the agent) switches it; it lasts
 * while the person's page holds it.
 */
export const VoiceMode = voiceInputPlugin.remote("mode", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { on: bool() },
	methods: { set: method(obj({ on: bool() })) },
	ticks: {
		read: { gives: ["on"] },
		send: { gives: ["on", "set"] },
	},
});

/** The person's pause (seconds of silence) that ends an utterance. */
export const MIN_PAUSE = 0.5;
export const MAX_PAUSE = 2;
export const DEFAULT_PAUSE = 0.8;

/** Whether the person wants their transcripts cleaned up by the model. */
export const PolishPreference = voiceInputPlugin.preference<boolean>("polish", {
	version: 1,
	schema: bool(),
	default: false,
});

/** The person's pause before an utterance ends. */
export const PausePreference = voiceInputPlugin.preference<number>("pause", {
	version: 1,
	schema: num({ min: MIN_PAUSE, max: MAX_PAUSE }),
	default: DEFAULT_PAUSE,
});

/** The Parakeet v3 model's size in MB (what the download button says). */
export const MODEL_MB = 641;

/** The Parakeet model download (on the server): its state for the settings page, and its two actions. */
export const VoiceModel = voiceInputPlugin.remote("model", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { status: str(), done: num(), total: num(), problem: str() },
	methods: {
		download: method(obj({})),
		remove: method(obj({})),
	},
});

/** When the polish pass runs: after each phrase, or once when the person stops voice mode. */
export const POLISH_WHEN = ["utterance", "end"] as const;
export type PolishWhen = (typeof POLISH_WHEN)[number];

/** The person's choice of when polish runs. */
export const PolishWhenPreference = voiceInputPlugin.preference<PolishWhen>("polish-when", {
	version: 1,
	schema: oneOf(...POLISH_WHEN),
	default: "end",
});

/** The proofreader instructions the person sends with their transcripts (the pi-couch template when unchanged). */
export const PromptPreference = voiceInputPlugin.preference<string>("prompt", {
	version: 1,
	schema: str({ max: 4000 }),
	default: DEFAULT_POLISH_PROMPT,
});
