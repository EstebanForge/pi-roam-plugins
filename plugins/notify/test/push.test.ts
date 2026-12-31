// What goes to a push service: encrypted as the standard's own example is, signed so that it can be checked, and only
// ever to a push service.
import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { it } from "node:test";
import { encrypted, isService, newKeys, signed, takesQuietly, topicOf } from "../push.ts";
import { browserKeys, decrypted } from "./receiver.ts";

it("encrypts as RFC 8291's example does", () => {
	const body = encrypted(
		"When I grow up, I want to be a watermelon",
		{
			p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
			auth: "BTBZMqHH6r4Tts7J_aSIgg",
		},
		{
			salt: Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
			privateKey: Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"),
		},
	);
	assert.equal(
		body.toString("base64url"),
		"DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
	);
});

it("can be read by its browser alone", () => {
	const mine = browserKeys();
	const text = JSON.stringify({ title: "Größe ✓", body: "x".repeat(2_000) });
	const body = encrypted(text, mine.address);
	assert.equal(decrypted(body, mine), text);
	assert.throws(() => decrypted(body, browserKeys()));
	assert.ok(!body.includes("title"));
});

it("signs for that push service, with an address to complain to", () => {
	const keys = newKeys();
	const now = Date.UTC(2026, 0, 1);
	const said = signed("https://web.push.apple.com/Qabc", "https://pi.example.com", keys, now);
	const [, token = "", key = ""] = /^vapid t=([^,]+), k=(.+)$/.exec(said) ?? [];
	assert.equal(key, keys.publicKey);
	const [head = "", claims = "", signature = ""] = token.split(".");
	const point = Buffer.from(key, "base64url");
	const jwk = {
		kty: "EC",
		crv: "P-256",
		x: point.subarray(1, 33).toString("base64url"),
		y: point.subarray(33).toString("base64url"),
	};
	assert.ok(
		verify(
			"sha256",
			Buffer.from(`${head}.${claims}`),
			{ key: createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363" },
			Buffer.from(signature, "base64url"),
		),
	);
	const { aud, sub, exp } = JSON.parse(Buffer.from(claims, "base64url").toString());
	assert.equal(aud, "https://web.push.apple.com");
	assert.equal(sub, "https://pi.example.com");
	assert.ok(exp * 1000 > now && exp * 1000 <= now + 24 * 60 * 60_000);
});

it("writes to push services alone", () => {
	for (const good of [
		"https://fcm.googleapis.com/fcm/send/abc",
		"https://updates.push.services.mozilla.com/wpush/v2/abc",
		"https://web.push.apple.com/abc",
		"https://wns2-par02p.notify.windows.com/w/?token=abc",
	])
		assert.ok(isService(good), good);
	for (const bad of [
		"http://fcm.googleapis.com/x",
		"https://fcm.googleapis.com.evil.com/x",
		"https://evilpush.apple.com/x",
		"https://127.0.0.1/x",
		"https://web.push.apple.com:8443/x",
		"file:///etc/passwd",
		"no address",
	])
		assert.ok(!isService(bad), bad);
	assert.ok(isService("http://127.0.0.1:9/x", "http://127.0.0.1:9"));
	assert.ok(!takesQuietly("https://web.push.apple.com/abc"));
	assert.ok(takesQuietly("https://fcm.googleapis.com/fcm/send/abc"));
});

it("names a topic that push services take and that says nothing", () => {
	assert.match(topicOf("a session"), /^[\w-]{32}$/);
	assert.equal(topicOf("a"), topicOf("a"));
	assert.notEqual(topicOf("a"), topicOf("b"));
});
