// The voice input settings' defaults and the pure helpers over them. The settings' shape lives in contract.ts.

import type { VoiceInputSettings } from "./contract.ts";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";

export type { VoiceInputSettings } from "./contract.ts";
export { SETTINGS_KEYS, SETTINGS_READ } from "./contract.ts";

/** The sidecar's default loopback address (the sherpa-dictate systemd unit's -addr). */
export const DEFAULT_SIDECAR = "127.0.0.1:8100";

/** The polish model's default: the cheapest flash tier at MINIMAL thinking (pi-couch ADR-0019). */
export const DEFAULT_POLISH_MODEL = "gemini-3.5-flash-lite";

/** The environment variable the API key is read from unless `keyEnv` names another. */
export const DEFAULT_KEY_ENV = "GEMINI_API_KEY";

export const DEFAULTS: VoiceInputSettings = {
	sidecar: DEFAULT_SIDECAR,
	polishModel: DEFAULT_POLISH_MODEL,
	keyEnv: DEFAULT_KEY_ENV,
	prompt: DEFAULT_POLISH_PROMPT,
	own: true,
	binary: "",
	modelDir: "",
	keySet: false,
};

/** The environment variable `settings` names for the API key (GEMINI_API_KEY when blank). */
export function keyEnvName(settings: VoiceInputSettings): string {
	const name = settings.keyEnv.trim();
	return name === "" ? DEFAULT_KEY_ENV : name;
}

/** The API key from `env` ("" when unset). Never stored, never logged. */
export function envKeyFor(
	settings: VoiceInputSettings,
	env: Readonly<Record<string, string | undefined>> = process.env,
): string {
	return (env[keyEnvName(settings)] ?? "").trim();
}

/** Whether the polish pass can run: given a prompt and a key (from Secrets or the environment). */
export function polishAvailable(
	settings: VoiceInputSettings,
	env: Readonly<Record<string, string | undefined>> = process.env,
	secret = false,
): boolean {
	return settings.prompt.trim() !== "" && (secret || envKeyFor(settings, env) !== "");
}
