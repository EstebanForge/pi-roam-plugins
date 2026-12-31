// A push service of this machine, for the tests: it keeps what comes and reads it as the browser would.
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type BrowserKeys = {
	readonly privateKey: string;
	readonly address: { readonly p256dh: string; readonly auth: string };
};

export function browserKeys(): BrowserKeys {
	const pair = createECDH("prime256v1");
	pair.generateKeys();
	return {
		privateKey: pair.getPrivateKey("base64url"),
		address: { p256dh: pair.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") },
	};
}

export function decrypted(body: Buffer, { privateKey, address }: BrowserKeys): string {
	const salt = body.subarray(0, 16);
	const length = body[20] as number;
	const theirs = body.subarray(21, 21 + length);
	const sealed = body.subarray(21 + length);
	const pair = createECDH("prime256v1");
	pair.setPrivateKey(Buffer.from(privateKey, "base64url"));
	const derive = (key: Uint8Array, by: Uint8Array, info: Uint8Array | string, size: number) =>
		Buffer.from(hkdfSync("sha256", key, by, info, size));
	const both = Buffer.concat([Buffer.from("WebPush: info\0"), pair.getPublicKey(), theirs]);
	const shared = derive(pair.computeSecret(theirs), Buffer.from(address.auth, "base64url"), both, 32);
	const cipher = createDecipheriv(
		"aes-128-gcm",
		derive(shared, salt, "Content-Encoding: aes128gcm\0", 16),
		derive(shared, salt, "Content-Encoding: nonce\0", 12),
	);
	cipher.setAuthTag(sealed.subarray(-16));
	const text = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]);
	// Its last sign says that nothing follows.
	return text.subarray(0, -1).toString("utf8");
}

export type Came = {
	readonly path: string;
	readonly headers: Readonly<Record<string, unknown>>;
	readonly body: Buffer;
};

export async function receiver() {
	const came: Came[] = [];
	/** What it answers a path with, 201 where nothing is said. */
	const answers = new Map<string, number>();
	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk);
		came.push({ path: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks) });
		response.writeHead(answers.get(request.url ?? "") ?? 201).end();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
		came,
		answers,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}
