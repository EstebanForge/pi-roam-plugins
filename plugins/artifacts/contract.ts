// The artifact kind (`estebanforge.artifacts.artifact`): a visual deliverable an agent declares for a session's
// Artifacts panel, one thing per declaration. Its state holds what the panel lists and shows (the kind, a markdown
// body, a link address, the stored files' metadata); its bytes live in the plugin's server store, keyed by the
// thing's id, and are served only through the signed view route. Data only: every facet imports it.

import {
	arr,
	bool,
	editor,
	EpochMs,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { artifactsPlugin } from "./plugin.ts";

/** The plugin's message catalog, for translations (`translations`). */
export { messages } from "./messages.ts";

/** The four kinds of artifact the tool declares. */
export const ARTIFACT_KINDS = ["markdown", "html", "images", "url"] as const;

/** An artifact's kind. */
export const ArtifactType = oneOf("markdown", "html", "images", "url");

/** An artifact's kind (see `ArtifactType`). */
export type ArtifactType = Static<typeof ArtifactType>;

/** `value` as an artifact kind; anything else reads as markdown (a stored row checked at the boundary). */
export function toArtifactType(value: string): ArtifactType {
	return value === "html" || value === "images" || value === "url" ? value : "markdown";
}

/** The most characters a markdown body may carry. */
export const MAX_MARKDOWN_CHARS = 512_000;

/** The most images one artifact may hold. */
export const MAX_IMAGES = 12;

/** The most bytes one stored file may carry (raw bytes, before base64). */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;

/** The longest link address an artifact may declare. */
export const MAX_URL_CHARS = 2048;

/** One stored file of an artifact as its state lists it: its ref (the route's name), its original name, type and size. */
export const ArtifactFile = obj({
	ref: str({ min: 1, max: 64 }),
	name: str({ min: 1, max: 255 }),
	mime: str({ min: 1, max: 100 }),
	size: int({ min: 0, max: MAX_FILE_BYTES }),
});

/** One stored file of an artifact (see `ArtifactFile`). */
export type ArtifactFile = Static<typeof ArtifactFile>;

/** An artifact: its kind, markdown body, link address, stored files and when it was declared. */
export const ArtifactKind = artifactsPlugin.thing("artifact", {
	version: 1,
	make: { atLeast: editor },
	state: {
		kind: ArtifactType,
		content: str(),
		url: str(),
		files: arr(ArtifactFile),
		createdAt: EpochMs,
		/** HTML only: the page may load https resources (scripts, styles, images, fonts, media, fetch). */
		allowNetwork: bool(),
	},
	methods: {
		/** Stores one file (base64 bytes) and answers its ref. */
		addFile: method(
			obj({ name: str({ min: 1, max: 255 }), mime: str({ min: 1, max: 100 }), base64: str({ min: 1 }) }),
			obj({ ref: str() }),
		),
		/**
		 * A signed address of the view route for stored file `ref`, for the calling person's sign-in; refused for a
		 * caller with no sign-in (an agent).
		 */
		view: method(obj({ ref: str({ min: 1, max: 64 }) }), obj({ url: str() })),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["kind", "content", "url", "files", "createdAt", "allowNetwork", "view"],
			atLeast: viewer,
		},
		write: { label: messages.message("tickWrite"), gives: ["read", "addFile"], atLeast: participant },
	},
	input: obj({
		kind: ArtifactType,
		content: opt(str({ max: MAX_MARKDOWN_CHARS })),
		url: opt(str({ max: MAX_URL_CHARS })),
		allowNetwork: opt(bool()),
	}),
});

/** An artifact's id: a thing of `ArtifactKind`. */
export type ArtifactId = IdOf<typeof ArtifactKind>;

/** An artifact's id as a schema (see `ArtifactId`). */
export const ArtifactId = str<ArtifactId>();
