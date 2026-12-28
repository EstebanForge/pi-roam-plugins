// The artifacts store on the server (`ArtifactsStore`): each artifact's metadata and stored files, keyed by its id.
// Files are written once, never changed; all of it lives as long as the artifact. It checks no caller: the
// `Artifacts` and `Artifact` contracts' admission does. `addFile` checks that the artifact belongs to the session the
// caller names, so one session's worker never writes into another's artifact.

import {
	bool,
	EpochMs,
	epochNow,
	eq,
	evolveTable,
	type FacetHost,
	int,
	invalid,
	method,
	obj,
	opt,
	type PiRoamPrincipal,
	queries,
	query,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ArtifactFile, ArtifactId, ArtifactRow, ArtifactType, MAX_IMAGES, toArtifactType } from "./contract.ts";
import { decodeArtifactBase64 } from "./lib/artifacts.ts";
import { ALLOWED_MIMES } from "./own.ts";
import { artifactsPlugin } from "./plugin.ts";

/** What a reader gets of an artifact: its session, kind, markdown body, link address, declaration time and network flag. */
const ArtifactMeta = obj({
	workspace: WorkspaceId,
	kind: ArtifactType,
	content: str(),
	url: str(),
	createdAt: EpochMs,
	allowNetwork: bool(),
});

/** Every artifact's metadata row, keyed by the artifact's id. Version 2 adds `allowNetwork` (null: false). */
const ArtifactsV1 = artifactsPlugin.table("artifacts", {
	version: 1,
	columns: { artifact: ArtifactId, kind: str(), content: str(), url: str(), createdAt: EpochMs },
	key: ["artifact"],
});
const ArtifactsV2 = evolveTable(ArtifactsV1, (table) => table.add("allowNetwork", opt(bool())));
/**
 * Version 3: the session each artifact belongs to and its title (`""` before the move off per-artifact things; the
 * server's adoption step fills those rows and removes their old things).
 */
const Artifacts = evolveTable(ArtifactsV2, (table) =>
	table.add("workspace", str<WorkspaceId>({ default: "" })).add("name", str({ default: "" })),
);

/** Every stored file, keyed by its artifact and ref; `data` is the base64 bytes. */
const Files = artifactsPlugin.table("files", {
	version: 1,
	columns: { artifact: ArtifactId, ref: str(), name: str(), mime: str(), size: int(), data: str() },
	key: ["artifact", "ref"],
});

/** The last ref minted: the next is above it, so refs increase with time. */
let lastRef = 0n;

/**
 * A ref for a new stored file: 12 lower-case hex chars (the view route's and `isFileRef`'s shape), milliseconds since
 * the epoch shifted left 7 and above the last ref, so a file list reads in insertion order (an image slideshow keeps
 * the order the agent passed).
 */
function nextRef(): string {
	const candidate = BigInt(Date.now()) << 7n;
	const value = candidate > lastRef ? candidate : lastRef + 1n;
	lastRef = value;
	return value.toString(16).padStart(12, "0");
}

/** Each artifact's metadata and stored files, keyed by its id; its named queries and every write. */
export const ArtifactsStore = artifactsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Artifact `artifact`'s metadata row; none until created. */
		artifact: queries(ArtifactMeta, { one: obj({ artifact: ArtifactId }) }),
		/** Artifact `artifact`'s stored files' metadata, in insertion order (their refs increase with time). */
		files: queries(ArtifactFile, { ofArtifact: obj({ artifact: ArtifactId }) }),
		/** Session `workspace`'s artifacts, by id (time ordered, oldest first). */
		rows: queries(ArtifactRow, { ofSession: obj({ workspace: WorkspaceId }) }),
		/** Writes a new artifact's metadata row. */
		create: method(
			obj({
				artifact: ArtifactId,
				workspace: WorkspaceId,
				name: str(),
				kind: ArtifactType,
				content: str(),
				url: str(),
				allowNetwork: bool(),
			}),
		),
		/** Gives an artifact made before the move off things its session and title; safe to repeat. */
		adopt: method(obj({ artifact: ArtifactId, workspace: WorkspaceId, name: str() })),
		/**
		 * Stores one file of artifact `artifact`, which must belong to `workspace` — base64 bytes, bounded; answers its
		 * minted ref.
		 */
		addFile: method(
			obj({ artifact: ArtifactId, workspace: WorkspaceId, name: str(), mime: str(), base64: str() }),
			obj({ ref: str() }),
		),
		/** Stored file `ref` of artifact `artifact`: its name, MIME type and base64 bytes. */
		readFile: method(obj({ artifact: ArtifactId, ref: str() }), obj({ name: str(), mime: str(), data: str() })),
	},
});

/** Serves `ArtifactsStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ArtifactsStore, (_params, self) => {
		const artifacts = self.table(Artifacts);
		const files = self.table(Files);
		return {
			artifact: self.queries(
				artifacts,
				{
					map: ({ workspace, kind, content, url, createdAt, allowNetwork }) => ({
						workspace,
						kind: toArtifactType(kind),
						content,
						url,
						createdAt,
						allowNetwork: allowNetwork === true,
					}),
					reads: ["workspace", "kind", "content", "url", "createdAt", "allowNetwork"],
				},
				{
					one: ({ artifact }: { artifact: ArtifactId }) =>
						query(Artifacts).where((row) => eq(row.artifact, artifact)),
				},
			),
			files: self.queries(
				files,
				{
					map: ({ ref, name, mime, size }) => ({ ref, name, mime, size }),
					reads: ["ref", "name", "mime", "size"],
				},
				{
					ofArtifact: ({ artifact }: { artifact: ArtifactId }) =>
						query(Files).where((row) => eq(row.artifact, artifact)),
				},
			),
			rows: self.queries(
				artifacts,
				{
					map: ({ artifact, name, kind, createdAt }) => ({
						artifact,
						name,
						kind: toArtifactType(kind),
						createdAt,
					}),
					reads: ["artifact", "name", "kind", "createdAt"],
				},
				{
					ofSession: ({ workspace }: { workspace: WorkspaceId }) =>
						query(Artifacts).where((row) => eq(row.workspace, workspace)),
				},
			),
			create: ({ artifact, workspace, name, kind, content, url, allowNetwork }, ctx) =>
				self.tx(async (tx) => {
					tx.put(artifacts, {
						artifact,
						workspace,
						name,
						kind,
						content,
						url,
						allowNetwork,
						createdAt: epochNow(),
					});
					return null;
				}, ctx),
			adopt: ({ artifact, workspace, name }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(artifacts, { artifact });
					if (row === undefined) return null;
					tx.put(artifacts, { ...row, workspace, name });
					return null;
				}, ctx),
			addFile: ({ artifact, workspace, name, mime, base64 }, ctx) =>
				self.tx(async (tx) => {
					if (!ALLOWED_MIMES.has(mime)) throw invalid("args", `artifacts: unsupported mime type ${mime}`);
					const owner = await tx.get(artifacts, { artifact });
					if (owner === undefined || owner.workspace !== workspace) {
						throw invalid("args", `artifacts: no artifact ${artifact} in this session`);
					}
					const bytes = decodeArtifactBase64(base64);
					const existing = await tx.page(
						files,
						query(Files).where((row) => eq(row.artifact, artifact)),
						MAX_IMAGES,
					);
					if (existing.items.length >= MAX_IMAGES) {
						throw invalid("args", `artifacts: an artifact holds at most ${MAX_IMAGES} files`);
					}
					const ref = nextRef();
					tx.put(files, { artifact, ref, name, mime, size: bytes.length, data: base64 });
					return { ref };
				}, ctx),
			readFile: ({ artifact, ref }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(files, { artifact, ref });
					if (row === undefined) throw invalid("args", `artifacts: no stored file ${ref}`);
					return { name: row.name, mime: row.mime, data: row.data };
				}, ctx),
		};
	});
}
