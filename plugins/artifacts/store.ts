// The artifacts store on the server (`ArtifactsStore`): each artifact's metadata and stored files, keyed by its thing
// id. Files are written once, never changed; all of it lives as long as the thing (the kind's `deleted` clears it).
// It checks no caller: the things layer admits them.

import { randomBytes } from "node:crypto";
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
} from "@earendil-works/pi-roam/v1";
import { ArtifactFile, ArtifactId, ArtifactType, MAX_IMAGES, toArtifactType } from "./contract.ts";
import { ALLOWED_MIMES } from "./own.ts";
import { artifactsPlugin } from "./plugin.ts";
import { decodeArtifactBase64 } from "./lib/artifacts.ts";

/** What a reader gets of an artifact: its kind, markdown body, link address, declaration time and network flag. */
const ArtifactMeta = obj({ kind: ArtifactType, content: str(), url: str(), createdAt: EpochMs, allowNetwork: bool() });

/** Every artifact's metadata row, keyed by the artifact's thing id. Version 2 adds `allowNetwork` (null: false). */
const ArtifactsV1 = artifactsPlugin.table("artifacts", {
	version: 1,
	columns: { artifact: ArtifactId, kind: str(), content: str(), url: str(), createdAt: EpochMs },
	key: ["artifact"],
});
const Artifacts = evolveTable(ArtifactsV1, (table) => table.add("allowNetwork", opt(bool())));

/** Every stored file, keyed by its artifact and ref; `data` is the base64 bytes. */
const Files = artifactsPlugin.table("files", {
	version: 1,
	columns: { artifact: ArtifactId, ref: str(), name: str(), mime: str(), size: int(), data: str() },
	key: ["artifact", "ref"],
});

/** Each artifact's metadata and stored files, keyed by its thing id; its named queries and every write. */
export const ArtifactsStore = artifactsPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Artifact `artifact`'s metadata row; none until created. */
		artifact: queries(ArtifactMeta, { one: obj({ artifact: ArtifactId }) }),
		/** Artifact `artifact`'s stored files' metadata, in insertion order. */
		files: queries(ArtifactFile, { ofArtifact: obj({ artifact: ArtifactId }) }),
		/** Writes a new artifact's metadata row. */
		create: method(obj({ artifact: ArtifactId, kind: ArtifactType, content: str(), url: str(), allowNetwork: bool() })),
		/** Stores one file of artifact `artifact` (base64 bytes, bounded); answers its minted ref. */
		addFile: method(
			obj({ artifact: ArtifactId, name: str(), mime: str(), base64: str() }),
			obj({ ref: str() }),
		),
		/** Stored file `ref` of artifact `artifact`: its name, MIME type and base64 bytes. */
		readFile: method(
			obj({ artifact: ArtifactId, ref: str() }),
			obj({ name: str(), mime: str(), data: str() }),
		),
		/** Removes an artifact's metadata and files. Safe to repeat. */
		clear: method(obj({ artifact: ArtifactId })),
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
					map: ({ kind, content, url, createdAt, allowNetwork }) => ({
						kind: toArtifactType(kind),
						content,
						url,
						createdAt,
						allowNetwork: allowNetwork === true,
					}),
					reads: ["kind", "content", "url", "createdAt", "allowNetwork"],
				},
				{ one: ({ artifact }: { artifact: ArtifactId }) => query(Artifacts).where((row) => eq(row.artifact, artifact)) },
			),
			files: self.queries(
				files,
				{
					map: ({ ref, name, mime, size }) => ({ ref, name, mime, size }),
					reads: ["ref", "name", "mime", "size"],
				},
				{ ofArtifact: ({ artifact }: { artifact: ArtifactId }) => query(Files).where((row) => eq(row.artifact, artifact)) },
			),
			create: ({ artifact, kind, content, url, allowNetwork }, ctx) =>
				self.tx(async (tx) => {
					tx.put(artifacts, { artifact, kind, content, url, allowNetwork, createdAt: epochNow() });
					return null;
				}, ctx),
			addFile: ({ artifact, name, mime, base64 }, ctx) =>
				self.tx(async (tx) => {
					if (!ALLOWED_MIMES.has(mime)) throw invalid("args", `artifacts: unsupported mime type ${mime}`);
					const bytes = decodeArtifactBase64(base64);
					const existing = await tx.page(files, query(Files).where((row) => eq(row.artifact, artifact)), MAX_IMAGES);
					if (existing.items.length >= MAX_IMAGES) {
						throw invalid("args", `artifacts: an artifact holds at most ${MAX_IMAGES} files`);
					}
					const ref = randomBytes(6).toString("hex");
					tx.put(files, { artifact, ref, name, mime, size: bytes.length, data: base64 });
					return { ref };
				}, ctx),
			readFile: ({ artifact, ref }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(files, { artifact, ref });
					if (row === undefined) throw invalid("args", `artifacts: no stored file ${ref}`);
					return { name: row.name, mime: row.mime, data: row.data };
				}, ctx),
			clear: ({ artifact }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(artifacts, (row) => eq(row.artifact, artifact));
					tx.deleteWhere(files, (row) => eq(row.artifact, artifact));
					return null;
				}, ctx),
		};
	});
}
