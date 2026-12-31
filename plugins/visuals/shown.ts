// Which lines of an answer show a file, and why one can't be. A line of its own says what is to be seen and where the file
// is, "After: `/work/after.png`": plain Markdown, which reads the same without this plugin. Pure, so tests read it without a
// page.
import { isFullPath, lastName, resolvedPath } from "@earendil-works/pi-roam/v1";

/** A line that shows the file at `path`, as it is written. `said`: what is to be seen, `""` where the path stands alone. */
export type Line = { readonly said: string; readonly path: string; readonly kind: "picture" | "film" };
/** Why a file isn't shown, a text of `messages.ts` each. */
export type Reason = "gone" | "large" | "unshown" | "denied" | "away";

/** What a browser draws and nothing in it runs. */
const KINDS: Readonly<Record<string, Line["kind"]>> = {
	png: "picture",
	jpg: "picture",
	jpeg: "picture",
	webp: "picture",
	gif: "picture",
	mp4: "film",
	webm: "film",
};
/** The most a file has (bytes): a picture is loaded whole, a film in pieces as it plays. */
const MOST = { picture: 20_000_000, film: 200_000_000 } as const;
/** A longer text is a paragraph that happens to end in a path. */
const SAID_MOST = 200;

/** What the file named `path` is by its name; `undefined` for any other and for a hidden one. */
export function kindOfFile(path: string): Line["kind"] | undefined {
	const name = lastName(path);
	const at = name.lastIndexOf(".");
	return at <= 0 || name.startsWith(".") ? undefined : KINDS[name.slice(at + 1).toLowerCase()];
}

/** The line `before`, a code span of `path`, `after`; `undefined` where it shows nothing. */
export function lineOf(before: string, path: string, after: string): Line | undefined {
	const words = before.trim();
	const said = words.replace(/\s*[:：]$/, "");
	if ((words !== "" && said === words) || said.length > SAID_MOST || !/^[\s.]*$/.test(after)) return undefined;
	// An address (`https:`), or a home folder, which only the machine knows.
	if (/^[a-z][a-z0-9+.-]+:/i.test(path) || /^(?:~|\/\/|\\\\)/.test(path) || /[\n*?]/.test(path)) return undefined;
	const kind = kindOfFile(path);
	return kind === undefined ? undefined : { said, path, kind };
}

/** `path` in full, a relative one from `folder`, where the conversation works. */
export const fullPathOf = (path: string, folder: string): string | undefined =>
	isFullPath(path) ? resolvedPath(path, "") : resolvedPath(folder, path);

/** Why the file `found` for a line of `kind` isn't shown. `found.path` is where links led. */
export function refused(
	kind: Line["kind"],
	found: { readonly path: string; readonly kind: string; readonly size: number },
): Reason | undefined {
	if (found.kind !== "file" || kindOfFile(found.path) !== kind) return "unshown";
	return found.size > MOST[kind] ? "large" : undefined;
}

/** What Files' refusal `key` means to who looks; without one the machine didn't answer. */
export function reasonOf(key: string | undefined): Reason {
	if (key === "notFound" || key === "notFolder") return "gone";
	return key === "outsideFolders" ? "denied" : key === "notFile" ? "unshown" : "away";
}
