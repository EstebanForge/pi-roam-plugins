// The artifacts plugin on the server: the store, the two contracts that serve a session's artifacts (`Artifacts`,
// `Artifact`), the legacy thing kind (kept only so old artifacts stay readable until adopted, and their retirement
// finds a registered kind), the view route that serves a stored file into the pane (HTML under its own sandboxed CSP,
// images inline by their stored type), the page's permission to frame it, and the one-time move of artifacts declared
// as things (v0.1.x) into the store, removing those things so they leave the session's "+" menu.

import {
	type Admission,
	type AdmitSelf,
	type AllowedOf,
	allow,
	type Ctx,
	checkValue,
	constant,
	contribute,
	defineFacet,
	deny,
	type EpochMs,
	type FacetHost,
	forbidden,
	invalid,
	isChordError,
	type PiRoamPrincipal,
	type Reference,
	reportError,
	type Self,
	type SessionId,
	ThingsList,
	uuidv7,
	type Watchable,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	callerOfPrincipal,
	Gives,
	givesTo,
	Http,
	type HttpRequest,
	type HttpResponse,
	ServerRuntime,
	serveSelections,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { DEFAULTS } from "./config.ts";
import {
	Artifact,
	ArtifactId,
	Artifacts,
	ArtifactsSettings,
	ArtifactsSettingsKind,
	LEGACY_ARTIFACT_KIND,
	LegacyArtifactKind,
	MAX_IMAGES,
} from "./contract.ts";
import { validateArtifactInput } from "./lib/artifacts.ts";
import { messages } from "./messages.ts";
import { artifactHeaders, isFileRef, VIEW_PATH, viewPath } from "./own.ts";
import { artifactsPlugin } from "./plugin.ts";
import { AwakeSessions } from "./sessions.ts";
import { ArtifactsStore, serveStore } from "./store.ts";

/** What the Pi's page CSP needs: a frame of the view route, which is the Pi's own origin (sandboxed by its own CSP). */
const FRAME_SOURCES: Readonly<Record<string, readonly string[]>> = { "frame-src": ["'self'"] };

/** Each settings thing's values, a value per thing: written by `making` from its input, retired with its thing. */
const SettingsValue = artifactsPlugin.thingValue(ArtifactsSettingsKind, "values", {
	version: 1,
	schema: ArtifactsSettings,
	empty: DEFAULTS,
});

/** Only the fields given are written over the stored ones. */
function defined<T extends object>(change: T): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, value] of Object.entries(change)) {
		if (value !== undefined) (out as Record<string, unknown>)[key] = value;
	}
	return out;
}

/** Serves the Artifacts settings thing: its stored values and their writes. */
function serveSettings(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, ArtifactsSettingsKind, {
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const value = SettingsValue.at(self, thing);
			const stored = value.value;
			return {
				drawInChat: () => self.derive([stored], ([s]) => s.drawInChat),
				set: async (change, ctx) => {
					await value.update((now) => ({ ...now, ...defined(change) }), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			if (Object.values(input).every((on) => on === undefined)) return;
			await SettingsValue.start(thing, { ...DEFAULTS, ...defined(input) }, ctx);
		},
	});
}

export default defineFacet((host) => {
	serveStore(host);
	serveSettings(host);
	serveSelections(host, [AwakeSessions]);
	serveLegacyKind(host);
	host.serve(
		Artifacts,
		({ session }, _principal, _admitted, self) => {
			const store = self.get(ArtifactsStore, {});
			const workspace = session as unknown as WorkspaceId;
			adoptLegacyArtifacts(session, self);
			return {
				rows: () => self.list("rows", [[store.rows.ofSession, { workspace }]]).value,
				create: async ({ name, input }, ctx) => {
					const check = validateArtifactInput(input);
					if (!check.ok) {
						throw invalid(
							"args",
							check.message,
							check.messageKey === undefined ? undefined : { message: messages.message(check.messageKey) },
						);
					}
					const artifact = uuidv7() as ArtifactId;
					await store.create(
						{
							artifact,
							workspace,
							name,
							kind: check.kind,
							content: check.content,
							url: check.url,
							allowNetwork: check.allowNetwork,
						},
						ctx,
					);
					return { artifact };
				},
				addFile: ({ artifact, name, mime, base64 }, ctx) =>
					store.addFile({ artifact, workspace, name, mime, base64 }, ctx),
			};
		},
		{ admit: admitArtifacts },
	);
	host.serve(
		Artifact,
		({ session, artifact }, _principal, _admitted, self) => {
			const store = self.get(ArtifactsStore, {});
			const workspace = session as unknown as WorkspaceId;
			const meta = self.liveQuery(store.artifact.one, { artifact }, { first: 1 });
			// The artifact only where it belongs to this session: another session's id reads as absent, nothing of it leaks.
			const owned = self.derive([meta], ([{ rows }]) => {
				const row = rows[0];
				return row !== undefined && row.workspace === workspace ? row : null;
			});
			const files = self.liveQuery(store.files.ofArtifact, { artifact }, { first: MAX_IMAGES });
			return {
				found: () => self.derive([owned], ([row]) => row !== null),
				kind: () => self.derive([owned], ([row]) => row?.kind ?? "markdown"),
				content: () => self.derive([owned], ([row]) => row?.content ?? ""),
				url: () => self.derive([owned], ([row]) => row?.url ?? ""),
				createdAt: () => self.derive([owned], ([row]) => row?.createdAt ?? (0 as EpochMs)),
				allowNetwork: () => self.derive([owned], ([row]) => row?.allowNetwork === true),
				files: () =>
					self.derive([owned, files], ([row, { rows }]) =>
						row === null ? [] : rows.map(({ ref, name, mime, size }) => ({ ref, name, mime, size })),
					),
				view: async ({ ref }, ctx) => {
					if (owned.value === null) throw invalid("args", `artifacts: no artifact ${artifact} in this session`);
					return {
						url: await signedUrl(
							await ctx.get(SignIns, {}),
							ctx.principal,
							viewPath(workspace, artifact, ref),
							ctx,
						),
					};
				},
			};
		},
		{ admit: admitArtifact },
	);
	serveViews(host);
});

/**
 * Serves the legacy artifact kind (`LegacyArtifactKind`): its state and methods read the store, as the old kind did,
 * so artifacts declared before the move keep working until the adoption step removes them. It has no `making` and no
 * `deleted`: nothing new is made of it, and its `deleted` must not clear the store row the adoption step keeps.
 */
function serveLegacyKind(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, LegacyArtifactKind, {
		implement: ({ thing, workspace, self }) => {
			const store = self.get(ArtifactsStore, {});
			const artifact = thing as unknown as ArtifactId;
			const metaQuery = () => self.liveQuery(store.artifact.one, { artifact }, { first: 1 });
			let meta: ReturnType<typeof metaQuery> | undefined;
			const theMeta = () => {
				meta ??= metaQuery();
				return meta;
			};
			const filesQuery = () => self.liveQuery(store.files.ofArtifact, { artifact }, { first: MAX_IMAGES });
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
					self.derive([theFiles()], ([{ rows }]) =>
						rows.map(({ ref, name, mime, size }) => ({ ref, name, mime, size })),
					),
				addFile: ({ name, mime, base64 }, ctx) => store.addFile({ artifact, workspace, name, mime, base64 }, ctx),
				view: async ({ ref }, ctx) => ({
					url: await signedUrl(await ctx.get(SignIns, {}), ctx.principal, viewPath(workspace, artifact, ref), ctx),
				}),
			};
		},
	});
}

/** What a caller may do with a session's artifacts: nothing, read them, or read and write them. */
type Reach = "none" | "read" | "write";

/**
 * `principal`'s reach on session `session`'s artifacts: the server and the session's own worker may write; a person
 * present in the session (any role there) may read; anyone else, and another session's worker, nothing.
 */
function reachIn(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Reach> {
	switch (principal.kind) {
		case "server":
			return constant("write");
		case "worker":
			return constant(principal.session === session ? "write" : "none");
		case "person": {
			// Present in the session: a row of their own in its answers (`session` is the caller's text, never a prototype's).
			const answers = givesTo(self, session, callerOfPrincipal(principal));
			return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? "read" : "none"));
		}
	}
}

/** The denial of a caller not present in the session. */
function notHere(): Admission<never> {
	return deny("artifacts: not present in this session", messages.message("notPresent"));
}

/** Admission of `Artifacts`: present people read; the session's worker and the server write too. */
function admitArtifacts(
	params: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<AllowedOf<typeof Artifacts>>> {
	const readWrite: ("read" | "write")[] = ["read", "write"];
	const readOnly: ("read" | "write")[] = ["read"];
	return self.derive([reachIn(params, principal, self)], ([reach]) => {
		switch (reach) {
			case "write":
				return allow({ granted: readWrite });
			case "read":
				return allow({ granted: readOnly });
			case "none":
				return notHere();
		}
	}) as Watchable<Admission<AllowedOf<typeof Artifacts>>>;
}

/** Admission of `Artifact`: present people and the session's worker read. */
function admitArtifact(
	params: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<AllowedOf<typeof Artifact>>> {
	const readOnly: "read"[] = ["read"];
	return self.derive([reachIn(params, principal, self)], ([reach]) =>
		reach === "none" ? notHere() : allow({ granted: readOnly }),
	) as Watchable<Admission<AllowedOf<typeof Artifact>>>;
}

/**
 * The one-time move off per-artifact things (v0.1.x) for session `session`: each old artifact thing still living there
 * takes its session and title in the store, and the thing is removed so it leaves the session's things list (the "+"
 * menu). Safe to run again; a row that fails is reported and the rest go on, and the next view of the session's
 * artifacts tries the failed one again.
 */
function adoptLegacyArtifacts(session: SessionId, self: Self<PiRoamPrincipal>): void {
	const store = self.get(ArtifactsStore, {});
	const things = self.get(Things, {});
	const runtime = self.registry(ServerRuntime);
	const workspace = session as unknown as WorkspaceId;
	self.open(
		async (context) => {
			try {
				await runtime.value.host.root(
					async (ctx) => {
						const listed = await ctx.get(ThingsList, { workspace, kind: LEGACY_ARTIFACT_KIND, from: "here" });
						const list = await listed.list.watch(ctx);
						const rows = list.value.rows;
						await list.stop();
						for (const row of rows) {
							try {
								const artifact = row.thing as unknown as ArtifactId;
								await store.adopt({ artifact, workspace, name: row.name }, ctx);
								await things.remove({ thing: row.thing }, ctx);
							} catch (error) {
								reportError(`artifacts: adopting legacy artifact ${row.thing}`, error, context);
							}
						}
					},
					context,
					{ principal: { kind: "server" } },
				);
			} catch (error) {
				reportError("artifacts: listing legacy artifacts", error, context);
			}
		},
		() => {},
	);
}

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
 * person may not read the session's artifacts or is not signed in, 404 for a file it doesn't have.
 */
export async function view(request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	const { workspace: asked, artifact: named, ref } = request.params;
	// The address is the trust boundary: each part checked against its schema.
	if (checkValue(WorkspaceId, asked) !== undefined || checkValue(ArtifactId, named) !== undefined || !isFileRef(ref)) {
		return { kind: "error", status: 400 };
	}
	const workspace = asked as WorkspaceId;
	const id = named as ArtifactId;
	const principal = ctx.principal as PiRoamPrincipal | undefined;
	if (principal?.kind !== "person" || principal.signIn === undefined) return { kind: "error", status: 403 };
	// Present in the session the artifact belongs to: the same rule the contracts admit by (`reachIn`).
	const gives = await ctx.get(Gives, { workspace, callerKey: callerKey(principal) });
	const present = Object.hasOwn(gives.answers.value, workspace);
	gives.release();
	if (!present) return { kind: "error", status: 403 };
	const store = await ctx.get(ArtifactsStore, {});
	let meta: { readonly workspace: WorkspaceId; readonly allowNetwork: boolean } | undefined;
	try {
		meta = (await store.artifact.one.page({ artifact: id }, 1, ctx)).items[0];
	} catch (error) {
		if (isChordError(error) && error.code === "invalid") return { kind: "error", status: 404 };
		throw error;
	}
	if (meta === undefined || meta.workspace !== workspace) return { kind: "error", status: 404 };
	let file: { readonly name: string; readonly mime: string; readonly data: string };
	try {
		file = await store.readFile({ artifact: id, ref }, ctx);
	} catch (error) {
		if (isChordError(error) && error.code === "invalid") return { kind: "error", status: 404 };
		throw error;
	}
	const bytes = Buffer.from(file.data, "base64");
	if (file.mime === "text/html") {
		return {
			kind: "html",
			body: bytes.toString("utf8"),
			headers: artifactHeaders(request.framer, meta.allowNetwork),
		};
	}
	return {
		kind: "bytes",
		mime: file.mime,
		size: bytes.length,
		inline: true,
		read: async (offset, length) => bytes.subarray(offset, offset + length),
		headers: { "X-Content-Type-Options": "nosniff" },
	};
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
