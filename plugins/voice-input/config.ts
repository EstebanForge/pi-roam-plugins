// The voice input settings' defaults and the pure helpers over them. The settings' shape lives in contract.ts.

import type { VoiceInputSettings } from "./contract.ts";
import { DEFAULT_POLISH_PROMPT } from "./lib/prompt.ts";

export type { VoiceInputSettings } from "./contract.ts";
export { SETTINGS_KEYS } from "./contract.ts";

/** The sidecar's default loopback address (the sherpa-dictate systemd unit's -addr). */
export const DEFAULT_SIDECAR = "127.0.0.1:8100";

/** The polish model's default: the cheapest flash tier at MINIMAL thinking (pi-couch ADR-0019). */
export const DEFAULT_POLISH_MODEL = "gemini-3.5-flash-lite";

/** The environment variable the API key is read from unless `keyEnv` names another. */
export const DEFAULT_KEY_ENV = "GEMINI_API_KEY";

export const DEFAULTS: VoiceInputSettings = {
	sidecar: DEFAULT_SIDECAR,
	polish: false,
	polishModel: DEFAULT_POLISH_MODEL,
	keyEnv: DEFAULT_KEY_ENV,
	prompt: DEFAULT_POLISH_PROMPT,
};

/** The environment variable `settings` names for the API key (GEMINI_API_KEY when blank). */
export function keyEnvName(settings: VoiceInputSettings): string {
	const name = settings.keyEnv.trim();
	return name === "" ? DEFAULT_KEY_ENV : name;
}

/** The API key from `env` ("" when unset). Never stored, never logged. */
export function apiKeyFor(
	settings: VoiceInputSettings,
	env: Readonly<Record<string, string | undefined>> = process.env,
): string {
	return (env[keyEnvName(settings)] ?? "").trim();
}

/** Whether the polish pass can run: switched on, given a prompt and a key. */
export function polishAvailable(
	settings: VoiceInputSettings,
	env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
	return settings.polish && settings.prompt.trim() !== "" && apiKeyFor(settings, env) !== "";
}
