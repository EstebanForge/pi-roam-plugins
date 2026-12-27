// Names only this plugin's facets share: the route paths below /x/<name>/.

import { voiceInputPlugin } from "./plugin.ts";

/** GET: whether a sidecar is configured, whether it answers, and whether the polish pass is on. */
export const PROBE_PATH = voiceInputPlugin.route("probe");

/** POST: a 16 kHz mono s16 WAV body relayed to the sidecar's /transcribe; {"text"} back. */
export const TRANSCRIBE_PATH = voiceInputPlugin.route("transcribe");

/** POST: {"text"} cleaned up by the configured model; {"text"} back. */
export const POLISH_PATH = voiceInputPlugin.route("polish");
