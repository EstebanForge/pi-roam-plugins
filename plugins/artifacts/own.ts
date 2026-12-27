// The plugin's own names, which its facets share: not its public API, so no other plugin imports them.

import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ArtifactId } from "./contract.ts";
import { artifactsPlugin } from "./plugin.ts";

/** The view route's path: below it, the artifact's workspace, its id and the stored file's ref. */
export const VIEW_PATH = artifactsPlugin.route("view");

/** The view route's address of stored file `ref` of `artifact` from `workspace`. */
export function viewPath(workspace: WorkspaceId, artifact: ArtifactId, ref: string): string {
	return `${VIEW_PATH}/${encodeURIComponent(workspace)}/${encodeURIComponent(artifact)}/${encodeURIComponent(ref)}`;
}

/**
 * An HTML artifact's CSP: its inline styles and scripts, data: pictures, fonts and media, nothing loaded from
 * anywhere, no frames, forms, objects or plugins, and sandboxed with scripts but without `allow-same-origin`, which
 * gives it an opaque origin of its own (it reaches none of the Pi's sign-in, storage or objects).
 */
export const ARTIFACT_CSP = [
	"default-src 'none'",
	"script-src 'unsafe-inline'",
	"style-src 'unsafe-inline'",
	"img-src data: blob:",
	"font-src data:",
	"media-src data: blob:",
	"frame-src 'none'",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'none'",
	"sandbox allow-scripts",
].join("; ");

/**
 * An HTML artifact's CSP when the artifact was declared with `allowNetwork`: inline code plus https addresses for
 * scripts, styles, images, fonts, media and fetch (a CDN, remote assets). Still opaque origin (`sandbox allow-scripts`,
 * no `allow-same-origin`), still no frames, objects, plugins, forms or base changes.
 */
export const ARTIFACT_CSP_NETWORK = [
	"default-src 'none'",
	"script-src 'unsafe-inline' https:",
	"style-src 'unsafe-inline' https:",
	"img-src data: blob: https:",
	"font-src data: https:",
	"media-src data: blob: https:",
	"connect-src https:",
	"frame-src 'none'",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'none'",
	"sandbox allow-scripts",
].join("; ");

/** What an HTML artifact's answer adds: its CSP (the route's replaces the page's), framed by the Pi's own page and by
 * the request's framer (the Radius shell around the Pi's page), as the HTML widgets' frame route does. `allowNetwork`
 * picks the relaxed CSP (see `ARTIFACT_CSP_NETWORK`). */
export function artifactHeaders(framer: string | undefined, allowNetwork = false): Readonly<Record<string, string>> {
	const csp = allowNetwork ? ARTIFACT_CSP_NETWORK : ARTIFACT_CSP;
	if (framer === undefined) {
		return { "Content-Security-Policy": `${csp}; frame-ancestors 'self'`, "X-Frame-Options": "SAMEORIGIN" };
	}
	return { "Content-Security-Policy": `${csp}; frame-ancestors 'self' ${framer}` };
}

/** The MIME types a stored artifact file may have. */
export const ALLOWED_MIMES: ReadonlySet<string> = new Set([
	"text/html",
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/bmp",
]);

/** Whether `ref` is a ref the store minted: 12 lower-case hex characters. */
export function isFileRef(ref: unknown): ref is string {
	return typeof ref === "string" && /^[0-9a-f]{12}$/.test(ref);
}
