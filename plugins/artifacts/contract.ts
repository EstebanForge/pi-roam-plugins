// The artifacts plugin's data and contracts. An artifact is a row in the plugin's own server store, keyed by its id
// and belonging to the session it was declared in; two remote contracts serve them to that session's people and its
// worker: `Artifacts` (the session's list, declaring one and storing its files) and `Artifact` (one artifact's content
// and a signed view address per stored file). Data only: every facet imports it.

import {
	admin,
	arr,
	type Brand,
	bool,
	EpochMs,
	editor,
	int,
	listOf,
	method,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	SessionId,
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

/** The longest title an artifact may carry. */
export const MAX_NAME_CHARS = 200;

/** One stored file of an artifact as its state lists it: its ref (the route's name), its original name, type and size. */
export const ArtifactFile = obj({
	ref: str({ min: 1, max: 64 }),
	name: str({ min: 1, max: 255 }),
	mime: str({ min: 1, max: 100 }),
	size: int({ min: 0, max: MAX_FILE_BYTES }),
});

/** One stored file of an artifact (see `ArtifactFile`). */
export type ArtifactFile = Static<typeof ArtifactFile>;

/** An artifact's id: a string (UUIDv7, time ordered), minted by the plugin's server when it is declared. */
export type ArtifactId = Brand<string, "estebanforge.artifacts.artifact">;

/** An artifact's id as a schema (see `ArtifactId`). */
export const ArtifactId = str<ArtifactId>();

/** One row of a session's artifact list: its id, its title, its kind and when it was declared. */
export const ArtifactRow = obj({
	artifact: ArtifactId,
	name: str({ max: MAX_NAME_CHARS }),
	kind: ArtifactType,
	createdAt: EpochMs,
});

/** One row of a session's artifact list (see `ArtifactRow`). */
export type ArtifactRow = Static<typeof ArtifactRow>;

/** What declaring an artifact hands over: its kind, markdown body, link address and network flag. */
export const ArtifactInput = obj({
	kind: ArtifactType,
	content: opt(str({ max: MAX_MARKDOWN_CHARS })),
	url: opt(str({ max: MAX_URL_CHARS })),
	allowNetwork: opt(bool()),
});

/** What declaring an artifact hands over (see `ArtifactInput`). */
export type ArtifactInput = Static<typeof ArtifactInput>;

/**
 * A session's artifacts, on the server: `rows` is the session's list (oldest first), `create` declares one for the
 * session and `addFile` stores a file on one. Admitted for a person present in the session (Read), the session's own
 * worker (Read and Write) and the server.
 */
export const Artifacts = artifactsPlugin.remote("api", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { rows: listOf(ArtifactRow) },
	methods: {
		/** Declares an artifact named `name` in the session; answers its id. */
		create: method(
			obj({ name: str({ min: 1, max: MAX_NAME_CHARS }), input: ArtifactInput }),
			obj({ artifact: ArtifactId }),
		),
		/** Stores one file (base64 bytes) on artifact `artifact` of this session; answers its ref. */
		addFile: method(
			obj({
				artifact: ArtifactId,
				name: str({ min: 1, max: 255 }),
				mime: str({ min: 1, max: 100 }),
				base64: str({ min: 1 }),
			}),
			obj({ ref: str() }),
		),
	},
	ticks: {
		read: { gives: ["rows"] },
		write: { gives: ["rows", "create", "addFile"] },
	},
});

/**
 * One artifact of a session, on the server: its content (`found`: false for an id the session doesn't hold) and
 * `view`, a signed address of a stored file for the calling person's sign-in. Admitted for a person present in the
 * session, the session's own worker and the server.
 */
export const Artifact = artifactsPlugin.remote("one", {
	version: 1,
	params: { session: SessionId, artifact: ArtifactId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		found: bool(),
		kind: ArtifactType,
		content: str(),
		url: str(),
		files: arr(ArtifactFile),
		createdAt: EpochMs,
		allowNetwork: bool(),
	},
	methods: {
		/**
		 * A signed address of the view route for stored file `ref`, for the calling person's sign-in; refused for a
		 * caller with no sign-in (an agent).
		 */
		view: method(obj({ ref: str({ min: 1, max: 64 }) }), obj({ url: str() })),
	},
	ticks: {
		read: { gives: ["found", "kind", "content", "url", "files", "createdAt", "allowNetwork", "view"] },
	},
});

/**
 * The kind artifacts were declared as before they moved into the store (v0.1.x). Nothing new is made of it (`make`
 * left out, so the add sheet never offers it): it stays registered so the old things keep working until the server's
 * adoption step moves them into the store and removes them, and so their retirement finds a registered kind instead of
 * waiting for one forever.
 */
export const LegacyArtifactKind = artifactsPlugin.thing("artifact", {
	version: 1,
	state: {
		kind: ArtifactType,
		content: str(),
		url: str(),
		files: arr(ArtifactFile),
		createdAt: EpochMs,
		allowNetwork: bool(),
	},
	methods: {
		addFile: method(
			obj({ name: str({ min: 1, max: 255 }), mime: str({ min: 1, max: 100 }), base64: str({ min: 1 }) }),
			obj({ ref: str() }),
		),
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

/** The legacy kind's name, for the adoption step's things listing. */
export const LEGACY_ARTIFACT_KIND = LegacyArtifactKind.name;

/** What the artifacts settings hold: `drawInChat` lets the agent draw in its answers, not only declare artifacts. */
export const ArtifactsSettings = obj({ drawInChat: bool() });
export type ArtifactsSettings = Static<typeof ArtifactsSettings>;

/** A change to the settings: only the fields given are written. */
export const SomeArtifactsSettings = obj({ drawInChat: opt(bool()) });
export type SomeArtifactsSettings = Static<typeof SomeArtifactsSettings>;

/**
 * The Artifacts settings thing: `drawInChat` (off by default) tells the agent it may draw with `openui-lang` blocks in
 * its answers. Off, the agent only declares artifacts; on, drawings in the chat join them.
 */
export const ArtifactsSettingsKind = artifactsPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: { drawInChat: bool() },
	methods: {
		set: method(SomeArtifactsSettings),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["drawInChat"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeArtifactsSettings,
	seed: { name: "Artifacts settings", input: {} },
});
