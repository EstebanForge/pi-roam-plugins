// Names only this plugin's facets share: the route path below /x/<name>/ and the query helper.

import { quotasPlugin } from "./plugin.ts";

/** GET: the effective provider settings and the cached quota snapshot for a workspace. */
export const STATE_PATH = quotasPlugin.route("state");

/** GET: one CPU/RAM sample of the Pi's machine. */
export const SYSTEM_PATH = quotasPlugin.route("system-metrics");

/** `path` with the workspace whose settings apply, as the route takes it (`?workspace=`). */
export function workspaceRoute(path: string, workspace: string): string {
	return `${path}?workspace=${encodeURIComponent(workspace)}`;
}
