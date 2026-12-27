// The artifact kind on the server: making validates its input, Read lists its state and a signed view address, Write
// stores files (bounded, allowlisted MIME types), and a Viewer can neither add files nor make one.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { ArtifactKind, MAX_IMAGES } from "../contract.ts";
import { artifactsPlugin } from "../plugin.ts";
import artifactsServer, { signedUrl } from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");

let k: KindServer<typeof ArtifactKind>;
beforeEach(async () => {
	k = await kindServer({ name: artifactsPlugin.name, root: ROOT, server: artifactsServer }, ArtifactKind, context);
});
afterEach(() => k.close());

describe("artifact kind", () => {
	it("makes a markdown artifact and lists its state to a Viewer", async () => {
		const artifact = await k.thingIn(k.pi, "Plan", { kind: "markdown", content: "# Plan" });
		const ann = await k.person("Ann");
		await k.role(k.pi, artifact, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, artifact, async (ref, ctx) => {
			assert.equal(ref.addFile, undefined);
			assert.ok(ref.view !== undefined);
			await until(ref.kind!, (kind) => kind === "markdown", within("the kind", ctx));
			assert.equal(ref.content!.value, "# Plan");
			assert.equal(ref.url!.value, "");
			assert.deepEqual(ref.files!.value, []);
			assert.ok((ref.createdAt!.value ?? 0) > 0);
		});
	});

	it("stores files for a Participant and refuses other MIME types", async () => {
		const artifact = await k.thingIn(k.pi, "Shots", { kind: "images" });
		const bob = await k.person("Bob");
		await k.role(k.pi, artifact, { kind: "person", person: bob.person }, "participant");
		await k.holding(bob, k.pi, artifact, async (ref, ctx) => {
			const { ref: fileRef } = await ref.addFile!({ name: "shot.png", mime: "image/png", base64: PNG }, ctx);
			assert.match(fileRef, /^[0-9a-f]{12}$/);
			await until(ref.files!, (files) => files.length === 1, within("the stored file", ctx));
			assert.deepEqual(ref.files!.value[0], { ref: fileRef, name: "shot.png", mime: "image/png", size: 12 });
			await assert.rejects(ref.addFile!({ name: "evil.pdf", mime: "application/pdf", base64: PNG }, ctx), /unsupported mime/);
			await assert.rejects(ref.addFile!({ name: "evil.svg", mime: "image/svg+xml", base64: PNG }, ctx), /unsupported mime/);
			await assert.rejects(ref.addFile!({ name: "shot.png", mime: "image/png", base64: "!!!!" }, ctx), /bad_base64/);
		});
	});

	it("holds at most MAX_IMAGES files per artifact", async () => {
		const artifact = await k.thingIn(k.pi, "Many", { kind: "images" });
		const bob = await k.person("Bob");
		await k.role(k.pi, artifact, { kind: "person", person: bob.person }, "participant");
		await k.holding(bob, k.pi, artifact, async (ref, ctx) => {
			for (let i = 0; i < MAX_IMAGES; i++) {
				await ref.addFile!({ name: `shot-${i}.png`, mime: "image/png", base64: PNG }, ctx);
			}
			await assert.rejects(
				ref.addFile!({ name: "one-too-many.png", mime: "image/png", base64: PNG }, ctx),
				/at most/,
			);
		});
	});

	it("validates the input a make carries", async () => {
		await assert.rejects(k.thingIn(k.pi, "Empty", { kind: "markdown", content: "  " }), /needs a body/);
		await assert.rejects(k.thingIn(k.pi, "Link", { kind: "url" }), /needs an address/);
		await assert.rejects(
			k.thingIn(k.pi, "Wrong", { kind: "url", url: "https://example.com", content: "extra" }),
			/only for markdown/,
		);
		await assert.rejects(
			k.thingIn(k.pi, "Wrong", { kind: "markdown", content: "# ok", url: "https://example.com" }),
			/only for link/,
		);
	});

	it("keeps allowNetwork off by default, on for html artifacts, and refuses it on other kinds", async () => {
		const html = await k.thingIn(k.pi, "Page", { kind: "html", allowNetwork: true });
		await k.role(k.pi, html, { kind: "person", person: (await k.person("Ann")).person }, "viewer");
		await k.holding(await k.person("Ann"), k.pi, html, async (ref, ctx) => {
			await until(ref.allowNetwork!, (on) => on === true, within("the network flag", ctx));
		});
		const plain = await k.thingIn(k.pi, "Plain", { kind: "html" });
		await k.role(k.pi, plain, { kind: "person", person: (await k.person("Bea")).person }, "viewer");
		await k.holding(await k.person("Bea"), k.pi, plain, async (ref, ctx) => {
			await until(ref.kind!, (kind) => kind === "html", within("the kind", ctx));
			assert.equal(ref.allowNetwork!.value, false);
		});
		await assert.rejects(k.thingIn(k.pi, "Bad", { kind: "markdown", content: "# x", allowNetwork: true }), /only for html/);
	});

	it("refuses a signed view address to a caller with no sign-in", async () => {
		await assert.rejects(signedUrl(undefined as never, undefined, "/x", {} as never), /sign-in/);
	});
});
