// The artifacts plugin on the server: the artifact kind's server (its metadata and files in the store, a signed view
// address per file), the view route that serves a stored file into the pane (HTML under its own sandboxed CSP,
// images inline by their stored type), and the page's permission to frame it.

import {
	checkValue,
	contribute,
	type Ctx,
	defineFacet,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import {
	abortWhenLost,
	Http,
	type HttpRequest,
	type HttpResponse,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { ArtifactId, ArtifactKind, MAX_IMAGES } from "./contract.ts";
import { messages } from "./messages.ts";
import { artifactHeaders, isFileRef, VIEW_PATH, viewPath } from "./own.ts";
import { artifactsPlugin } from "./plugin.ts";
import { ArtifactsStore, serveStore } from "./store.ts";

/** What the Pi's page CSP needs: a frame of the view route, which is the Pi's own origin (sandboxed by its own CSP). */
const FRAME_SOURCES: Readonly<Record<string, readonly string[]>> = { "frame-src": ["'self'"] };

export default defineFacet((host) => {
	serveStore(host);
	thingServer(host, ArtifactKind, {
		implement: ({ thing, workspace, self }) => {
			const store = self.get(ArtifactsStore, {});
			const metaQuery = () => self.liveQuery(store.artifact.one, { artifact: thing }, { first: 1 });
			let meta: ReturnType<typeof metaQuery> | undefined;
			const theMeta = () => {
				meta ??= metaQuery();
				return meta;
			};
			const filesQuery = () => self.liveQuery(store.files.ofArtifact, { artifact: thing }, { first: MAX_IMAGES });
			let files: ReturnType<typeof filesQuery> | undefined;
			const theFiles = () => {
				files ??= filesQuery();
				return files;
			};
			return {
				kind: () => self.derive([theMeta()], ([{ rows }]) => rows[0]?.kind ?? "markdown"),
				content: () => self.derive([theMeta()], ([{ rows }]) => rows[0]?.content ?? ""),
				url: () => self.derive([theMeta()], ([{ rows }]) => rows[0]?.url ?? ""),
				createdAt: () => self.derive([theMeta()], ([{ rows }]) => rows[0]?.createdAt ?? 0),
				allowNetwork: () => self.derive([theMeta()], ([{ rows }]) => rows[0]?.allowNetwork === true),
				files: () =>
					self.derive([theFiles()], ([{ rows }]) => rows.map(({ ref, name, mime, size }) => ({ ref, name, mime, size }))),
				addFile: ({ name, mime, base64 }, ctx) => store.addFile({ artifact: thing, name, mime, base64 }, ctx),
				view: async ({ ref }, ctx) => ({
					url: await signedUrl(await ctx.get(SignIns, {}), ctx.principal, viewPath(workspace, thing, ref), ctx),
				}),
			};
		},
		/** A new artifact's metadata row, before the commit that makes the thing; a throw makes nothing. */
		making: async ({ thing, input }, ctx) => {
			const { kind } = input;
			const content = input.content ?? "";
			const url = input.url ?? "";
			if (kind === "markdown" && content.trim() === "") {
				throw invalid("args", "artifacts: a markdown artifact needs a body", { message: messages.message("missingContent") });
			}
			if (kind === "url" && url.trim() === "") {
				throw invalid("args", "artifacts: a link artifact needs an address", { message: messages.message("badUrl") });
			}
			if (kind !== "markdown" && content !== "") {
				throw invalid("args", "artifacts: content is only for markdown artifacts");
			}
			if (kind !== "url" && url !== "") throw invalid("args", "artifacts: url is only for link artifacts");
			const allowNetwork = input.allowNetwork === true;
			if (allowNetwork && kind !== "html") {
				throw invalid("args", "artifacts: allowNetwork is only for html artifacts", { message: messages.message("allowNetworkOnly") });
			}
			await (await ctx.get(ArtifactsStore, {})).create({ artifact: thing, kind, content, url, allowNetwork }, ctx);
		},
		/** Its metadata and files go with it. The things layer may run this again: `clear` is safe to repeat. */
		deleted: async (thing, ctx) => {
			await (await ctx.get(ArtifactsStore, {})).clear({ artifact: thing }, ctx);
		},
	});
	serveViews(host);
});

/** Serves the view route on `host`, and lets the Pi's page frame it. */
function serveViews(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, artifactsPlugin.id("views"), (self) => {
		self.contribute(Http, {
			csp: FRAME_SOURCES,
			routes: {
				[`GET ${VIEW_PATH}/:workspace/:artifact/:ref`]: { handler: (request, ctx) => view(request, ctx) },
			},
		});
	});
}

/**
 * The answer to `request` on the view route: the stored file's bytes, 400 for a malformed address, 403 when the
 * person may not read the artifact, 404 for a file it doesn't have.
 */
async function view(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const { workspace: asked, artifact: named, ref } = request.params;
	// The address is the trust boundary: each part checked against its schema.
	if (checkValue(WorkspaceId, asked) !== undefined || checkValue(ArtifactId, named) !== undefined || !isFileRef(ref)) {
		return { kind: "error", status: 400 };
	}
	const workspace = asked as WorkspaceId;
	const id = named as ArtifactId;
	let artifact: Reference<typeof ArtifactKind.contract>;
	try {
		artifact = await ctx.get(ArtifactKind.contract, { workspace, thing: id });
	} catch (error) {
		if (isChordError(error) && error.code === "forbidden") return { kind: "error", status: 403 };
		throw error;
	}
	// Read withdrawn while the file is read cuts the read, and no body goes.
	const lost = new AbortController();
	try {
		// Read lets a person in: its `view` is the person's way to a file. The bytes come from the store, as Read gives
		// no person the file itself.
		if (artifact.view === undefined) return { kind: "error", status: 403 };
		abortWhenLost(artifact, "view", lost, ctx);
		const file = await (await ctx.get(ArtifactsStore, {})).readFile(
			{ artifact: id, ref },
			withAbortSignal(lost.signal, ctx),
		);
		if (lost.signal.aborted) return { kind: "error", status: 403 };
		const bytes = Buffer.from(file.data, "base64");
		if (file.mime === "text/html") {
			const allowNetwork = artifact.allowNetwork?.value === true;
			return { kind: "html", body: bytes.toString("utf8"), headers: artifactHeaders(request.framer, allowNetwork) };
		}
		return {
			kind: "bytes",
			mime: file.mime,
			size: bytes.length,
			inline: true,
			read: async (offset, length) => bytes.subarray(offset, offset + length),
			headers: { "X-Content-Type-Options": "nosniff" },
		};
	} catch (error) {
		if (lost.signal.aborted) return { kind: "error", status: 403 };
		if (isChordError(error) && error.code === "invalid") return { kind: "error", status: 404 };
		throw error;
	} finally {
		lost.abort();
		artifact.release();
	}
}

/**
 * Address `path` signed in as `principal`'s sign-in for an hour (a frame reloads when its layout moves, an image may be
 * drawn again), refused for a caller signed in otherwise (an agent, a bearer token): a link carries no bearer token.
 */
export async function signedUrl(
	signIns: Reference<typeof SignIns>,
	principal: PiRoamPrincipal | undefined,
	path: string,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<string> {
	if (principal?.kind !== "person" || principal.signIn === undefined) {
		throw forbidden("artifacts: viewing an artifact needs a person's sign-in", {
			message: messages.message("noSignIn"),
		});
	}
	return (await signIns.urlToken({ signIn: principal.signIn, path, lasts: "hour" }, ctx)).url;
}
