// What a provider fetcher reads from the machine: the home folder, the environment and the HTTP client.

import type { HttpGet } from "../http.ts";

export interface QuotaDeps {
	readonly home: string;
	readonly env: Record<string, string | undefined>;
	readonly get: HttpGet;
}

/** A readable failure message from an unknown thrown value. */
export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
