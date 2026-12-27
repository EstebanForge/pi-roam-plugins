// Pure helpers of the artifact tool and store: link validation, image sniffing, the jailed file read and base64
// bounds. No Pi Roam imports, so they are tested on their own.

import { readFileSync, realpathSync, statSync } from "node:fs";
import { basename, resolve, sep } from "node:path";
import { MAX_FILE_BYTES, MAX_URL_CHARS } from "../contract.ts";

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
	if (typeof base64 !== "string" || base64 === "" || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
		throw new Error("bad_base64");
	}
	const bytes = Buffer.from(base64, "base64");
	if (bytes.length === 0) throw new Error("empty_file");
	if (bytes.length > maxBytes) throw new Error("file_too_large");
	return bytes;
}
