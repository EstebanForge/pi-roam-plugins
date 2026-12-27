// The server's half of the sidecar contract: the health probe and the transcribe relay. node:http rather than fetch:
// fetch's default 300 s header timeout is shorter than a long batch clip's transcription, which the relay must outwait
// (pi-couch's client allows 900 s).

import http from "node:http";
import https from "node:https";

/** Batch Parakeet on CPU can transcribe slower than realtime near the clip ceiling. */
export const TRANSCRIBE_TIMEOUT_MS = 900_000;

/** The sidecar's clip ceiling: ~10 minutes of 16 kHz mono s16. */
export const MAX_CLIP_BYTES = 20 << 20;

const MAX_ANSWER_BYTES = 1 << 20;

type Answer = { readonly status: number; readonly body: string };

function baseUrl(addr: string): URL {
	return new URL(addr.includes("://") ? addr : `http://${addr}`);
}

function send(
	url: URL,
	init: {
		readonly method: string;
		readonly headers?: Readonly<Record<string, string>>;
		readonly body?: Uint8Array;
		readonly timeoutMs: number;
		readonly signal?: AbortSignal;
	},
): Promise<Answer> {
	const transport = url.protocol === "https:" ? https : http;
	return new Promise<Answer>((resolve, reject) => {
		const req = transport.request(
			url,
			{
				method: init.method,
				headers: init.headers,
				timeout: init.timeoutMs,
				...(init.signal === undefined ? {} : { signal: init.signal }),
			},
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > MAX_ANSWER_BYTES) {
						req.destroy(new Error("sidecar answer too large"));
						return;
					}
					chunks.push(chunk);
				});
				res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
				res.on("error", reject);
			},
		);
		req.on("timeout", () => req.destroy(new Error("sidecar timed out")));
		req.on("error", reject);
		if (init.body !== undefined) req.write(Buffer.from(init.body));
		req.end();
	});
}

/** Whether the sidecar answers its health check within `timeoutMs`. */
export async function sidecarHealthy(addr: string, timeoutMs = 800): Promise<boolean> {
	try {
		const answer = await send(new URL("/healthz", baseUrl(addr)), { method: "GET", timeoutMs });
		return answer.status === 200;
	} catch {
		return false;
	}
}

export type TranscribeAnswer =
	{ readonly kind: "text"; readonly text: string } | { readonly kind: "error"; readonly status: number };

/** Posts a 16 kHz mono s16 WAV to the sidecar's /transcribe; rejects only when the sidecar is unreachable. */
export async function transcribeAt(addr: string, wav: Uint8Array, signal?: AbortSignal): Promise<TranscribeAnswer> {
	const answer = await send(new URL("/transcribe", baseUrl(addr)), {
		method: "POST",
		headers: { "Content-Type": "audio/wav", "Content-Length": String(wav.length) },
		body: wav,
		timeoutMs: TRANSCRIBE_TIMEOUT_MS,
		...(signal === undefined ? {} : { signal }),
	});
	if (answer.status !== 200) {
		const status = answer.status >= 400 && answer.status <= 599 ? answer.status : 502;
		return { kind: "error", status };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer.body);
	} catch {
		return { kind: "error", status: 502 };
	}
	const text = typeof parsed === "object" && parsed !== null ? (parsed as { text?: unknown }).text : undefined;
	if (typeof text !== "string") return { kind: "error", status: 502 };
	return { kind: "text", text };
}
