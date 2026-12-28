// Names only this plugin's facets share: the route path below /x/<name>/ and the query helper.

import { quotasPlugin } from "./plugin.ts";

/** GET: the effective provider settings and the cached quota snapshot for a workspace. */
export const STATE_PATH = quotasPlugin.route("state");

/** `path` with the workspace whose settings apply, as the route takes it (`?workspace=`). */
export function workspaceRoute(path: string, workspace: string): string {
	return `${path}?workspace=${encodeURIComponent(workspace)}`;
}
