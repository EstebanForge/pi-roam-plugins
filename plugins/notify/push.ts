// Web Push without anyone's service in between: the text encrypted for one browser alone (RFC 8291), signed with this Pi's
// own key (VAPID, RFC 8292), and posted to the address that browser gave. The push service sees neither words nor names.
import {
	createCipheriv,
	createECDH,
	createHash,
	createPrivateKey,
	generateKeyPairSync,
	hkdfSync,
	randomBytes,
	sign,
} from "node:crypto";

/** This Pi's key pair: the public half as browsers take it (65 bytes, base64url), the private one as its number. */
export type Keys = { readonly publicKey: string; readonly privateKey: string };

/** Where one browser is reached, as its subscription says it. */
export type Address = { readonly endpoint: string; readonly p256dh: string; readonly auth: string };

export type Sending = {
	readonly text: string;
	/** How long it is worth delivering to a phone that is off (seconds). */
	readonly ttl: number;
	/** One not delivered yet is replaced by the next of the same topic (32 characters of base64url at most). */
	readonly topic: string;
	/** Who sends, for the push service to complain to: this Pi's own address. */
	readonly from: string;
};

/** `gone`: the browser takes no more, for good. `later`: worth another try. */
export type Sent = "sent" | "gone" | "later" | "refused";

const b64 = (bytes: Uint8Array | ArrayBuffer): string => Buffer.from(bytes as Uint8Array).toString("base64url");
const bytesOf = (text: string): Buffer => Buffer.from(text, "base64url");

export function newKeys(): Keys {
	const { d, x, y } = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
	const publicKey = b64(Buffer.concat([Buffer.of(4), bytesOf(x as string), bytesOf(y as string)]));
	return { publicKey, privateKey: d as string };
}

/** `text` as only the browser at `to` can read it (`aes128gcm`, in one record). */
export function encrypted(
	text: string,
	to: Pick<Address, "p256dh" | "auth">,
	// Given by the test of the standard's own example alone.
	given: { readonly salt?: Uint8Array; readonly privateKey?: Uint8Array } = {},
): Buffer {
	const theirs = bytesOf(to.p256dh);
	const once = createECDH("prime256v1");
	if (given.privateKey === undefined) once.generateKeys();
	else once.setPrivateKey(given.privateKey);
	const ours = once.getPublicKey();
	const salt = given.salt ?? randomBytes(16);
	const derive = (key: Uint8Array, by: Uint8Array, info: Uint8Array | string, length: number) =>
		Buffer.from(hkdfSync("sha256", key, by, info, length));
	const both = Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]);
	const shared = derive(once.computeSecret(theirs), bytesOf(to.auth), both, 32);
	const cipher = createCipheriv(
		"aes-128-gcm",
		derive(shared, salt, "Content-Encoding: aes128gcm\0", 16),
		derive(shared, salt, "Content-Encoding: nonce\0", 12),
	);
	// The record's size, and 2: the last record.
	const size = Buffer.alloc(4);
	size.writeUInt32BE(4096);
	const body = Buffer.concat([cipher.update(text, "utf8"), cipher.update(Buffer.of(2)), cipher.final()]);
	return Buffer.concat([salt, size, Buffer.of(ours.length), ours, body, cipher.getAuthTag()]);
}

/** What says that it is this Pi that sends, for the push service at `endpoint` alone, for half a day. */
export function signed(endpoint: string, from: string, { publicKey, privateKey }: Keys, now: number): string {
	const point = bytesOf(publicKey);
	const key = createPrivateKey({
		format: "jwk",
		key: {
			kty: "EC",
			crv: "P-256",
			d: privateKey,
			x: b64(point.subarray(1, 33)),
			y: b64(point.subarray(33)),
		},
	});
	const part = (value: object) => b64(Buffer.from(JSON.stringify(value)));
	const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: from };
	const said = `${part({ typ: "JWT", alg: "ES256" })}.${part(claims)}`;
	const signature = sign("sha256", Buffer.from(said), { key, dsaEncoding: "ieee-p1363" });
	return `vapid t=${said}.${b64(signature)}, k=${publicKey}`;
}

/** A topic for `tag`, as short as push services take it, which says nothing of what it is about. */
export const topicOf = (tag: string): string => createHash("sha256").update(tag).digest("base64url").slice(0, 32);

/** The push services of the browsers there are: Chrome, Edge and their kin, Firefox, Safari. */
const SERVICES = [
	/^fcm\.googleapis\.com$/,
	/\.push\.services\.mozilla\.com$/,
	/\.notify\.windows\.com$/,
	/\.push\.apple\.com$/,
];

/**
 * Whether `endpoint` is a push service's: nothing else is ever written to, whatever a page says. `also`: the origin of a
 * stand-in, for tests.
 */
export function isService(endpoint: string, also?: string): boolean {
	const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined;
	if (url === undefined) return false;
	if (also !== undefined && url.origin === also) return true;
	return url.protocol === "https:" && url.port === "" && SERVICES.some((one) => one.test(url.hostname));
}

/**
 * Whether the browser behind `endpoint` may be told something without showing anything. Safari takes a page's
 * notifications away for that, so an iPhone is tidied up when Pi is next opened there, or by the next notification.
 */
export const takesQuietly = (endpoint: string): boolean => !new URL(endpoint).hostname.endsWith(".push.apple.com");

/** Longer, and the push service is not there. */
const PATIENCE = 15_000;

export async function post(
	to: Address,
	{ text, ttl, topic, from }: Sending,
	keys: Keys,
	signal: AbortSignal,
): Promise<Sent> {
	let status: number;
	try {
		const response = await fetch(to.endpoint, {
			method: "POST",
			headers: {
				Authorization: signed(to.endpoint, from, keys, Date.now()),
				"Content-Encoding": "aes128gcm",
				"Content-Type": "application/octet-stream",
				TTL: String(ttl),
				Topic: topic,
				Urgency: "high",
			},
			body: new Uint8Array(encrypted(text, to)),
			redirect: "manual",
			signal: AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]),
		});
		await response.body?.cancel();
		status = response.status;
	} catch {
		return "later";
	}
	if (status >= 200 && status < 300) return "sent";
	if (status === 404 || status === 410) return "gone";
	return status === 429 || status >= 500 ? "later" : "refused";
}
