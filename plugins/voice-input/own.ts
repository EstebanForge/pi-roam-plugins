// Names only this plugin's facets share: the route paths below /x/<name>/.

import { voiceInputPlugin } from "./plugin.ts";

/** GET: whether a sidecar is configured, whether it answers, and whether the polish pass is on. */
export const PROBE_PATH = voiceInputPlugin.route("probe");

/** POST: a 16 kHz mono s16 WAV body relayed to the sidecar's /transcribe; {"text"} back. */
export const TRANSCRIBE_PATH = voiceInputPlugin.route("transcribe");

/** POST: {"text"} cleaned up by the configured model; {"text"} back. */
export const POLISH_PATH = voiceInputPlugin.route("polish");

/** POST { client, events: [{ t, message }] }: the page's voice diagnostics, into the server's log. */
export const LOG_PATH = voiceInputPlugin.route("log");

/** `path` with the workspace whose settings apply, as the routes take it (`?workspace=`). */
export function workspaceRoute(path: string, workspace: string): string {
	return `${path}?workspace=${encodeURIComponent(workspace)}`;
}
