import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { Artifact, Artifacts, LEGACY_ARTIFACT_KIND, MAX_FILE_BYTES, toArtifactType } from "../contract.ts";
import {
	decodeArtifactBase64,
	insideBase,
	readArtifactFile,
	sniffImage,
	validateArtifactInput,
	validHttpUrl,
} from "../lib/artifacts.ts";
import { messages } from "../messages.ts";
import { ARTIFACT_CSP, ARTIFACT_CSP_NETWORK, artifactHeaders, isFileRef, VIEW_PATH, viewPath } from "../own.ts";
import { artifactTool } from "../tools.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const BMP = new Uint8Array([0x42, 0x4d, 0, 0]);

describe("artifact helpers", () => {
	it("types images by their magic bytes and refuses anything else", () => {
		assert.equal(sniffImage(PNG)?.mime, "image/png");
		assert.equal(sniffImage(JPEG)?.mime, "image/jpeg");
		assert.equal(sniffImage(GIF)?.mime, "image/gif");
		assert.equal(sniffImage(WEBP)?.mime, "image/webp");
		assert.equal(sniffImage(BMP)?.mime, "image/bmp");
		assert.equal(sniffImage(new TextEncoder().encode("<html>not an image</html>")), undefined);
		assert.equal(sniffImage(new Uint8Array()), undefined);
	});

	it("accepts only absolute http(s) addresses with a host", () => {
		assert.equal(validHttpUrl("  https://example.com/a?b=1  "), "https://example.com/a?b=1");
		assert.equal(validHttpUrl("http://localhost:8080/x"), "http://localhost:8080/x");
		assert.equal(validHttpUrl("ftp://example.com"), undefined);
		assert.equal(validHttpUrl("/relative/path"), undefined);
		assert.equal(validHttpUrl("javascript:alert(1)"), undefined);
		assert.equal(validHttpUrl("https://example.com/has space"), undefined);
		assert.equal(validHttpUrl(`https://example.com/${"a".repeat(2048)}`), undefined);
		assert.equal(validHttpUrl(""), undefined);
	});

	it("bounds base64 decoding", () => {
		const bytes = decodeArtifactBase64(Buffer.from(PNG).toString("base64"));
		assert.deepEqual(new Uint8Array(bytes), PNG);
		assert.throws(() => decodeArtifactBase64("not base64!!"), /bad_base64/);
		assert.throws(() => decodeArtifactBase64(""), /bad_base64/);
		assert.throws(() => decodeArtifactBase64(Buffer.alloc(10, 1).toString("base64"), 4), /file_too_large/);
		assert.throws(() => decodeArtifactBase64(Buffer.alloc(0).toString("base64")), /bad_base64/);
		assert.equal(MAX_FILE_BYTES, 4 * 1024 * 1024);
	});

	it("checks whether a path is inside a base", () => {
		assert.equal(insideBase("/a/b", "/a/b"), true);
		assert.equal(insideBase("/a/b", "/a/b/c"), true);
		assert.equal(insideBase("/a/b", "/a/bc"), false);
		assert.equal(insideBase("/a/b/", "/a/b/c"), true);
	});
});

describe("jailed file read", () => {
	const root = mkdtempSync(join(tmpdir(), "artifacts-test-"));
	const cwd = join(root, "work");
	const tmp = join(root, "tmp");
	mkdirSync(cwd);
	mkdirSync(tmp);
	writeFileSync(join(cwd, "page.html"), "<h1>hi</h1>");
	writeFileSync(join(tmp, "shot.png"), PNG);
	writeFileSync(join(root, "outside.png"), PNG);
	after(() => rmSync(root, { recursive: true, force: true }));

	it("reads a file relative to the session folder and one in the temp dir", () => {
		const page = readArtifactFile("page.html", cwd, tmp);
		assert.equal(page.name, "page.html");
		assert.equal(page.bytes.toString("utf8"), "<h1>hi</h1>");
		const shot = readArtifactFile(join(tmp, "shot.png"), cwd, tmp);
		assert.equal(shot.name, "shot.png");
	});

	it("refuses a path outside the session folder and temp dir, a folder, and an oversized file", () => {
		assert.throws(() => readArtifactFile(join(root, "outside.png"), cwd, tmp), /path_outside_allowed_dirs/);
		assert.throws(() => readArtifactFile("/etc/hostname", cwd, tmp), /path_outside_allowed_dirs|ENOENT/);
		assert.throws(() => readArtifactFile(cwd, cwd, tmp), /not_a_regular_file/);
		assert.throws(() => readArtifactFile("page.html", cwd, tmp, 4), /file_too_large/);
		assert.throws(() => readArtifactFile("", cwd, tmp), /missing_file/);
	});
});

describe("artifact names and headers", () => {
	it("checks file refs", () => {
		assert.equal(isFileRef("0123456789ab"), true);
		assert.equal(isFileRef("0123456789AB"), false);
		assert.equal(isFileRef("short"), false);
		assert.equal(isFileRef(undefined), false);
		assert.equal(isFileRef("../etc/passwd"), false);
	});

	it("maps stored kind strings to the four kinds", () => {
		assert.equal(toArtifactType("html"), "html");
		assert.equal(toArtifactType("images"), "images");
		assert.equal(toArtifactType("url"), "url");
		assert.equal(toArtifactType("markdown"), "markdown");
		assert.equal(toArtifactType("bogus"), "markdown");
	});

	it("builds the view path under the plugin's route", () => {
		assert.match(VIEW_PATH, /estebanforge\.artifacts/);
		const path = viewPath("w 1" as never, "a/1" as never, "0123456789ab");
		assert.equal(path, `${VIEW_PATH}/w%201/a%2F1/0123456789ab`);
	});

	it("sandboxes HTML with scripts only and frames only the page and the shell", () => {
		assert.match(ARTIFACT_CSP, /sandbox allow-scripts/);
		assert.doesNotMatch(ARTIFACT_CSP, /allow-same-origin/);
		const plain = artifactHeaders(undefined);
		assert.match(plain["Content-Security-Policy"] ?? "", /frame-ancestors 'self'/);
		assert.equal(plain["X-Frame-Options"], "SAMEORIGIN");
		const framed = artifactHeaders("https://shell.example");
		assert.match(framed["Content-Security-Policy"] ?? "", /frame-ancestors 'self' https:\/\/shell\.example/);
		assert.equal(framed["X-Frame-Options"], undefined);
	});

	it("relaxes the CSP for https resources only when allowNetwork is on, keeping the opaque sandbox", () => {
		assert.match(ARTIFACT_CSP_NETWORK, /script-src 'unsafe-inline' https:/);
		assert.match(ARTIFACT_CSP_NETWORK, /style-src 'unsafe-inline' https:/);
		assert.match(ARTIFACT_CSP_NETWORK, /img-src data: blob: https:/);
		assert.match(ARTIFACT_CSP_NETWORK, /connect-src https:/);
		assert.match(ARTIFACT_CSP_NETWORK, /default-src 'none'/);
		assert.match(ARTIFACT_CSP_NETWORK, /sandbox allow-scripts/);
		assert.doesNotMatch(ARTIFACT_CSP_NETWORK, /allow-same-origin/);
		assert.doesNotMatch(ARTIFACT_CSP, /https:/);
		const strict = artifactHeaders(undefined);
		assert.match(
			strict["Content-Security-Policy"] ?? "",
			/default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';/,
		);
		const network = artifactHeaders(undefined, true);
		assert.match(network["Content-Security-Policy"] ?? "", /connect-src https:/);
		assert.match(network["Content-Security-Policy"] ?? "", /frame-ancestors 'self'/);
	});

	it("names the panel and its contracts", () => {
		assert.equal(messages.message("title").key, "title");
		assert.equal(messages.message("notPresent").key, "notPresent");
		assert.equal(Artifacts.name, "estebanforge.artifacts.api");
		assert.equal(Artifact.name, "estebanforge.artifacts.one");
		assert.equal(LEGACY_ARTIFACT_KIND, "estebanforge.artifacts.artifact");
	});
});

describe("artifact tool", () => {
	const tool = artifactTool(undefined);
	const api = { conversationId: "c1" } as never;
	const context = {} as never;
	const call = async (params: Record<string, unknown>) => {
		const result = (await tool.execute(params as never, api, context)) as {
			output?: readonly { text?: string }[];
			details?: unknown;
			isError?: boolean;
		};
		return { reply: JSON.parse(result.output?.[0]?.text ?? "{}"), isError: result.isError, details: result.details };
	};

	it("is the direct artifact tool and records the artifact it made as its subject", () => {
		assert.equal(tool.name, "artifact");
		assert.equal(tool.direct, true);
		assert.match(tool.description, /Artifacts panel/);
		assert.match(tool.description, /Sample Data/);
		assert.deepEqual(
			tool.subject?.({ title: "T", kind: "markdown" } as never, {
				structuredOutput: undefined,
				details: { ok: true, artifact: "a1", refs: [] },
			}),
			{ artifact: "a1" },
		);
		assert.deepEqual(tool.subject?.({ title: "T", kind: "markdown" } as never, undefined), {});
	});

	it("refuses incomplete or malformed declarations before touching the session", async () => {
		assert.equal((await call({ title: " ", kind: "markdown", content: "# x" })).reply.error, "missing_title");
		assert.equal((await call({ title: "T", kind: "markdown", content: "  " })).reply.error, "missing_content");
		assert.equal((await call({ title: "T", kind: "url", url: "ftp://x" })).reply.error, "bad_url");
		assert.equal((await call({ title: "T", kind: "html" })).reply.error, "missing_file");
		assert.equal((await call({ title: "T", kind: "images", files: [] })).reply.error, "missing_files");
		const failed = await call({ title: "T", kind: "markdown", content: "  " });
		assert.equal(failed.isError, true);
		assert.deepEqual(failed.details, { ok: false, error: "missing_content" });
	});
});

describe("validateArtifactInput", () => {
	it("accepts valid markdown, link, html and images inputs", () => {
		assert.deepEqual(validateArtifactInput({ kind: "markdown", content: "# Plan" }), {
			ok: true,
			kind: "markdown",
			content: "# Plan",
			url: "",
			allowNetwork: false,
		});
		assert.deepEqual(validateArtifactInput({ kind: "url", url: " https://example.com/x " }), {
			ok: true,
			kind: "url",
			content: "",
			url: "https://example.com/x",
			allowNetwork: false,
		});
		assert.equal(validateArtifactInput({ kind: "html", allowNetwork: true }).ok, true);
		assert.equal(validateArtifactInput({ kind: "images" }).ok, true);
	});

	it("refuses every invalid combination with its code, message and message key", () => {
		assert.deepEqual(validateArtifactInput({ kind: "markdown", content: "  " }), {
			ok: false,
			code: "missing_content",
			message: "artifacts: a markdown artifact needs a body",
			messageKey: "missingContent",
		});
		assert.equal(
			(validateArtifactInput({ kind: "markdown", content: "x".repeat(512_001) }) as { code: string }).code,
			"content_too_large",
		);
		assert.deepEqual(validateArtifactInput({ kind: "url" }), {
			ok: false,
			code: "bad_url",
			message: "artifacts: a link artifact needs an address",
			messageKey: "badUrl",
		});
		assert.equal((validateArtifactInput({ kind: "url", url: "ftp://x" }) as { code: string }).code, "bad_url");
		assert.equal(
			(validateArtifactInput({ kind: "url", url: "https://example.com", content: "extra" }) as { code: string })
				.code,
			"content_not_allowed",
		);
		assert.equal(
			(validateArtifactInput({ kind: "markdown", content: "# ok", url: "https://example.com" }) as { code: string })
				.code,
			"url_not_allowed",
		);
		assert.deepEqual(validateArtifactInput({ kind: "markdown", content: "# ok", allowNetwork: true }), {
			ok: false,
			code: "allow_network_html_only",
			message: "artifacts: allowNetwork is only for html artifacts",
			messageKey: "allowNetworkOnly",
		});
	});
});
