// The artifact tool: the agent declares a visual deliverable (markdown body, a self-contained HTML file, one or more
// screenshot paths, or an http(s) link). The call stores the artifact and its files in the plugin's server store, in
// the session it was called from (not as a thing, so it never shows as a tab in the session's "+" menu); the Artifacts
// pane lists it and serves it. File paths are read on the session's machine, jailed to the session folder and the temp
// dir, bounded in size, and images are typed by their magic bytes, so a misnamed file never passes as an image.

import { tmpdir } from "node:os";
import { arr, bool, type Context, described, type JsonObject, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Artifacts, MAX_IMAGES, MAX_MARKDOWN_CHARS, MAX_URL_CHARS } from "./contract.ts";
import { readArtifactFile, sniffImage, validateArtifactInput } from "./lib/artifacts.ts";

/** What a failed call answers: the error's code, as the tool's own words. */
type ArtifactReply =
	| { readonly ok: true; readonly artifact: string; readonly refs: string[] }
	| { readonly ok: false; readonly error: string };

/** The artifact tool's one line: what it declares and that the person sees it in the Artifacts panel. */
const DESCRIPTION =
	"Present a visual deliverable to the session's Artifacts panel (the Artifacts tab beside the transcript). Four kinds: " +
	'markdown (rich text page: pass the full markdown body as "content"), ' +
	'html (write the file first with your file tools, then pass its path as "file"; inline every style, script, image ' +
	"and diagram, or pass allowNetwork: true to let the page load https resources such as a CDN library, remote " +
	"fonts or images; the page stays sandboxed in an opaque origin), " +
	'images (pass one or more screenshot paths as "files"; they display as a slideshow), ' +
	'url (pass an http(s) address as "url"; it opens in a new browser tab). ' +
	"Honesty: label invented or example data as Sample Data and estimates as Estimates in markdown and html artifacts; " +
	"never present invented numbers as measured results.";

/** The session's working folder now, for relative paths; refused (never the server's folder) when the session's machine cannot be resolved. */
async function sessionCwd(
	harness: { readonly value: OpenHarness | undefined } | undefined,
	conversationId: unknown,
	context: Context,
): Promise<{ readonly cwd: string } | { readonly error: string }> {
	try {
		const open = harness?.value;
		if (open === undefined) return { error: "no session machine is open yet" };
		const location = await open.location(conversationKey(conversationId as never), context);
		if (location === undefined) return { error: "this session works on no machine" };
		const env = await open.env(location, context);
		if (env === undefined) return { error: "this session's machine is not available" };
		const local = new NodeExecutionEnv({ cwd: "/" });
		if (env.id !== local.id) {
			return {
				error: `this session works on another machine (${location.folder}); artifacts read files on the machine Pi Roam's server runs on`,
			};
		}
		return { cwd: env.cwd };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

/** The `artifact` tool: declared directly (the model calls it) and under the kind's namespace. */
export function artifactTool(harness: { readonly value: OpenHarness | undefined } | undefined) {
	return defineTool({
		name: "artifact",
		direct: true,
		description: DESCRIPTION,
		parameters: obj({
			title: str({ min: 1, max: 200 }),
			kind: oneOf("markdown", "html", "images", "url"),
			content: opt(str({ max: MAX_MARKDOWN_CHARS })),
			file: opt(str({ max: 4096 })),
			files: opt(arr(str({ max: 4096 }), { max: MAX_IMAGES })),
			url: opt(str({ max: MAX_URL_CHARS })),
			allowNetwork: opt(
				described(
					bool(),
					"html only: let the page load scripts, styles, images, fonts, media and fetch from https addresses (a CDN, remote assets). Default false: self-contained, no network.",
				),
			),
		}),
		subject: (_args, outcome): JsonObject => {
			const artifact = (outcome?.details as { readonly artifact?: unknown } | undefined)?.artifact;
			return typeof artifact === "string" ? { artifact } : {};
		},
		execute: async (params, api, context) => {
			const reply = (value: ArtifactReply) => ({
				output: [{ type: "text" as const, text: JSON.stringify(value) }],
				details: value,
				...(value.ok ? {} : { isError: true }),
			});
			const fail = (error: string) => reply({ ok: false, error });
			try {
				const title = typeof params.title === "string" ? params.title.trim() : "";
				if (title === "") return fail("missing_title");
				let content = "";
				let url = "";
				const files: { readonly name: string; readonly mime: string; readonly base64: string }[] = [];
				const allowNetwork = params.allowNetwork === true;
				if (params.kind === "markdown" || params.kind === "url") {
					const check = validateArtifactInput({
						kind: params.kind,
						content: typeof params.content === "string" ? params.content : "",
						url: typeof params.url === "string" ? params.url : "",
						allowNetwork,
					});
					if (!check.ok) return fail(check.code);
					content = check.content;
					url = check.url;
				} else {
					// Missing paths are refused before the session lookup, so a malformed call never touches it.
					const paths =
						params.kind === "images" && Array.isArray(params.files) ? params.files.slice(0, MAX_IMAGES) : [];
					if (params.kind === "html") {
						if (typeof params.file !== "string" || params.file.trim() === "") return fail("missing_file");
					} else if (paths.length === 0 || paths.some((path) => typeof path !== "string" || path.trim() === "")) {
						return fail("missing_files");
					}
					const folder = await sessionCwd(harness, api.conversationId, context);
					if ("error" in folder) return fail("session_not_ready");
					const cwd = folder.cwd;
					const tmp = process.env.TMPDIR || tmpdir();
					if (params.kind === "html") {
						const read = readArtifactFile(params.file as string, cwd, tmp);
						files.push({ name: read.name, mime: "text/html", base64: read.bytes.toString("base64") });
					} else {
						for (const path of paths) {
							const read = readArtifactFile(path as string, cwd, tmp);
							const image = sniffImage(read.bytes);
							if (image === undefined) return fail("unsupported_image");
							files.push({ name: read.name, mime: image.mime, base64: read.bytes.toString("base64") });
						}
					}
				}
				const checked = validateArtifactInput({ kind: params.kind, content, url, allowNetwork });
				if (!checked.ok) return fail(checked.code);
				const result = await chord(async (ctx) => {
					const session = ctx.principal?.kind === "worker" ? ctx.principal.session : undefined;
					if (session === undefined) throw new Error("session_not_ready");
					const artifacts = await ctx.get(Artifacts, { session });
					const { artifact } = await artifacts.create!(
						{
							name: title,
							input: {
								kind: params.kind,
								...(params.kind === "markdown" ? { content } : {}),
								...(params.kind === "url" ? { url } : {}),
								...(allowNetwork ? { allowNetwork: true } : {}),
							},
						},
						ctx,
					);
					const refs: string[] = [];
					for (const file of files) {
						const { ref } = await artifacts.addFile!(
							{ artifact, name: file.name, mime: file.mime, base64: file.base64 },
							ctx,
						);
						refs.push(ref);
					}
					return { artifact, refs };
				}, context);
				return reply({ ok: true, artifact: result.artifact, refs: result.refs });
			} catch (error) {
				return fail(error instanceof Error ? error.message : "store_failed");
			}
		},
	});
}
