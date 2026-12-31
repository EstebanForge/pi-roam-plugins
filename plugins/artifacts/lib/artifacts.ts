// Pure helpers of the artifact tool and store: link validation, image sniffing, the jailed file read and base64
// bounds. No Pi Roam imports, so they are tested on their own.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, resolve, sep } from "node:path";
import { type ArtifactType, MAX_FILE_BYTES, MAX_MARKDOWN_CHARS, MAX_URL_CHARS } from "../contract.ts";

/** An image's type as its magic bytes say it, or undefined for anything else (misnamed files never pass as images). */
export function sniffImage(bytes: Uint8Array): { readonly mime: string; readonly ext: string } | undefined {
	if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
		return { mime: "image/png", ext: "png" };
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return { mime: "image/jpeg", ext: "jpg" };
	}
	if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
		return { mime: "image/gif", ext: "gif" };
	}
	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return { mime: "image/webp", ext: "webp" };
	}
	if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return { mime: "image/bmp", ext: "bmp" };
	return undefined;
}

/** `raw` trimmed as an absolute http(s) address with a host, or undefined: whitespace, other schemes and overlong ones refused. */
export function validHttpUrl(raw: string): string | undefined {
	const url = raw.trim();
	if (url === "" || url.length > MAX_URL_CHARS || /\s/.test(url)) return undefined;
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
		if (parsed.hostname === "") return undefined;
		return url;
	} catch {
		return undefined;
	}
}

/** Whether `real` is `base` or inside it (both resolved paths). */
export function insideBase(base: string, real: string): boolean {
	if (real === base) return true;
	const prefix = base.endsWith(sep) ? base : base + sep;
	return real.startsWith(prefix);
}

/**
 * Reads `src` (relative to `cwd` when not absolute) for storage, jailed to `cwd` and `tmp`: a path outside them, a
 * non-regular file and one over `maxBytes` are refused (a prompt-injection exfil path into a served store).
 */
export function readArtifactFile(
	src: string,
	cwd: string,
	tmp: string,
	maxBytes: number = MAX_FILE_BYTES,
): { readonly name: string; readonly bytes: Buffer } {
	if (typeof src !== "string" || src.trim() === "") throw new Error("missing_file");
	const real = realpathSync(resolve(cwd, src));
	const bases: string[] = [];
	for (const candidate of [cwd, tmp]) {
		if (typeof candidate !== "string" || candidate === "") continue;
		try {
			bases.push(realpathSync(candidate));
		} catch {
			// A missing base allows nothing.
		}
	}
	if (!bases.some((base) => insideBase(base, real))) throw new Error("path_outside_allowed_dirs");
	const stat = statSync(real);
	if (!stat.isFile()) throw new Error("not_a_regular_file");
	if (stat.size > maxBytes) throw new Error("file_too_large");
	return { name: basename(real), bytes: readFileSync(real) };
}

/** Base64 `base64` decoded and bounded to `maxBytes` (1 byte to the cap); malformed input or an empty file is refused. */
export function decodeArtifactBase64(base64: string, maxBytes: number = MAX_FILE_BYTES): Buffer {
	if (
		typeof base64 !== "string" ||
		base64 === "" ||
		base64.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
	) {
		throw new Error("bad_base64");
	}
	const bytes = Buffer.from(base64, "base64");
	if (bytes.length === 0) throw new Error("empty_file");
	if (bytes.length > maxBytes) throw new Error("file_too_large");
	return bytes;
}

/** A refusal of an artifact input: the tool's error code, the server's message and, when it has one, its message key. */
export type ArtifactInputRefusal = {
	readonly ok: false;
	readonly code: string;
	readonly message: string;
	readonly messageKey?: "missingContent" | "badUrl" | "allowNetworkOnly";
};

/** A validated artifact input: the normalized kind, content, url and allowNetwork flag. */
export type ArtifactInputCheck =
	| {
			readonly ok: true;
			readonly kind: ArtifactType;
			readonly content: string;
			readonly url: string;
			readonly allowNetwork: boolean;
	  }
	| ArtifactInputRefusal;

/**
 * The artifact input rules, in one place: the artifact tool maps a refusal's code to its reply and the kind server
 * throws `invalid` from the same refusal's message and key, so the two cannot drift. Markdown needs a non-blank body
 * within the length cap; a link needs an http(s) address; content belongs to markdown only, a url to links only;
 * allowNetwork belongs to HTML only.
 */
export function validateArtifactInput(input: {
	readonly kind: string;
	readonly content?: string;
	readonly url?: string;
	readonly allowNetwork?: boolean;
}): ArtifactInputCheck {
	const kind: ArtifactType =
		input.kind === "html" || input.kind === "images" || input.kind === "url" ? input.kind : "markdown";
	const content = input.content ?? "";
	const url = input.url ?? "";
	const allowNetwork = input.allowNetwork === true;
	if (kind === "markdown") {
		if (content.trim() === "") {
			return {
				ok: false,
				code: "missing_content",
				message: "artifacts: a markdown artifact needs a body",
				messageKey: "missingContent",
			};
		}
		if (content.length > MAX_MARKDOWN_CHARS) {
			return {
				ok: false,
				code: "content_too_large",
				message: `artifacts: the markdown body is over ${MAX_MARKDOWN_CHARS} characters`,
			};
		}
	}
	let checkedUrl = "";
	if (kind === "url") {
		if (url.trim() === "") {
			return {
				ok: false,
				code: "bad_url",
				message: "artifacts: a link artifact needs an address",
				messageKey: "badUrl",
			};
		}
		const checked = validHttpUrl(url);
		if (checked === undefined) {
			return {
				ok: false,
				code: "bad_url",
				message: "artifacts: a link artifact needs an http or https address",
				messageKey: "badUrl",
			};
		}
		checkedUrl = checked;
	}
	if (kind !== "markdown" && content !== "") {
		return { ok: false, code: "content_not_allowed", message: "artifacts: content is only for markdown artifacts" };
	}
	if (kind !== "url" && url !== "") {
		return { ok: false, code: "url_not_allowed", message: "artifacts: url is only for link artifacts" };
	}
	if (allowNetwork && kind !== "html") {
		return {
			ok: false,
			code: "allow_network_html_only",
			message: "artifacts: allowNetwork is only for html artifacts",
			messageKey: "allowNetworkOnly",
		};
	}
	return { ok: true, kind, content: kind === "markdown" ? content : "", url: checkedUrl, allowNetwork };
}
