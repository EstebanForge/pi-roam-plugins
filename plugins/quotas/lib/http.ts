// A small GET client for the quota APIs: IPv4 only (some provider CDNs answer AAAA records the Pi's box cannot route),
// a hard timeout and a response body cap.

import http from "node:http";
import https from "node:https";

export interface HttpResult {
	readonly status: number;
	readonly body: string;
}

export type HttpGet = (url: string, headers: Record<string, string>, timeoutMs?: number) => Promise<HttpResult>;

const BODY_LIMIT = 1 << 20;

export const httpGet: HttpGet = (url, headers, timeoutMs = 20_000) =>
	new Promise<HttpResult>((resolve, reject) => {
		const parsed = new URL(url);
		const mod = parsed.protocol === "http:" ? http : https;
		const req = mod.request(
			parsed,
			{ method: "GET", headers, timeout: timeoutMs, family: 4 },
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size <= BODY_LIMIT) chunks.push(chunk);
				});
				res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
				res.on("error", reject);
			},
		);
		req.on("timeout", () => req.destroy(new Error("timed out")));
		req.on("error", reject);
		req.end();
	});
