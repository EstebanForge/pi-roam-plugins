// The quota service: one cached snapshot per enabled-provider set. A fresh cache answers as-is; a stale one answers
// instantly with refreshing set while a single background revalidate runs; a cold service (or a changed provider
// set) fetches once, outside any lock, and concurrent cold callers wait on that same fetch. The 10-minute TTL caps how
// often providers are contacted, so the page, its poll and the refresh button can never hammer provider APIs.

import os from "node:os";
import { httpGet, type HttpGet } from "./http.ts";
import { fetchAntigravityQuota } from "./providers/antigravity.ts";
import { fetchClaudeQuota } from "./providers/claude.ts";
import { fetchCodexQuota } from "./providers/codex.ts";
import { fetchCopilotQuota } from "./providers/copilot.ts";
import type { QuotaDeps } from "./providers/deps.ts";
import { fetchFireworksQuota } from "./providers/fireworks.ts";
import { fetchMinimaxQuota } from "./providers/minimax.ts";
import { fetchZaiQuota } from "./providers/zai.ts";
import { KNOWN_PROVIDER_IDS, type ProviderQuota, type QuotasSnapshot } from "./types.ts";

export const QUOTA_TTL_MS = 10 * 60 * 1000;

export type QuotaFetchers = Readonly<Record<string, (deps: QuotaDeps) => Promise<ProviderQuota>>>;

export const DEFAULT_FETCHERS: QuotaFetchers = {
	claude: fetchClaudeQuota,
	codex: fetchCodexQuota,
	copilot: fetchCopilotQuota,
	antigravity: fetchAntigravityQuota,
	zai: fetchZaiQuota,
	minimax: fetchMinimaxQuota,
	fireworks: fetchFireworksQuota,
};

export interface QuotaServiceOptions {
	readonly fetchers?: QuotaFetchers;
	readonly deps?: QuotaDeps;
	readonly now?: () => number;
}

interface Cached {
	readonly snapshot: QuotasSnapshot;
	readonly at: number;
	readonly signature: string;
}

export class QuotaService {
	readonly #fetchers: QuotaFetchers;
	readonly #deps: QuotaDeps;
	readonly #now: () => number;
	#cached: Cached | undefined;
	#inflight: { signature: string; promise: Promise<void> } | undefined;

	constructor(options: QuotaServiceOptions = {}) {
		this.#fetchers = options.fetchers ?? DEFAULT_FETCHERS;
		this.#deps =
			options.deps ??
			({
				home: os.homedir(),
				env: process.env,
				get: httpGet,
			} satisfies QuotaDeps);
		this.#now = options.now ?? Date.now;
	}

	async get(enabled: readonly string[]): Promise<QuotasSnapshot> {
		const ids = KNOWN_PROVIDER_IDS.filter((id) => enabled.includes(id));
		const signature = ids.join(",");
		const now = this.#now();
		const cached = this.#cached;
		if (cached !== undefined && cached.signature === signature && now - cached.at < QUOTA_TTL_MS) {
			return cloneSnapshot(cached.snapshot);
		}
		if (cached !== undefined && cached.signature === signature) {
			if (this.#inflight?.signature !== signature) void this.#revalidate(ids, signature);
			return { ...cloneSnapshot(cached.snapshot), refreshing: true };
		}
		await this.#fetchFor(ids, signature);
		return cloneSnapshot(this.#cached!.snapshot);
	}

	#revalidate(ids: readonly string[], signature: string): Promise<void> {
		return this.#fetchFor(ids, signature).catch(() => {});
	}

	#fetchFor(ids: readonly string[], signature: string): Promise<void> {
		if (this.#inflight?.signature === signature) return this.#inflight.promise;
		const promise = this.#fetch(ids)
			.then((snapshot) => {
				this.#cached = { snapshot, at: this.#now(), signature };
			})
			.finally(() => {
				if (this.#inflight?.promise === promise) this.#inflight = undefined;
			});
		this.#inflight = { signature, promise };
		return promise;
	}

	async #fetch(ids: readonly string[]): Promise<QuotasSnapshot> {
		const updatedAt = new Date(this.#now()).toISOString();
		const providers = await Promise.all(
			ids.map(async (id): Promise<ProviderQuota> => {
				const fetcher = this.#fetchers[id];
				if (fetcher === undefined) {
					return { id, name: id, plan: "", windows: [], updated_at: updatedAt, error: "unknown provider" };
				}
				try {
					return await fetcher(this.#deps);
				} catch (error) {
					return {
						id,
						name: id,
						plan: "",
						windows: [],
						updated_at: updatedAt,
						error: error instanceof Error ? error.message : String(error),
					};
				}
			}),
		);
		return { providers, updated_at: updatedAt };
	}
}

function cloneSnapshot(snapshot: QuotasSnapshot): QuotasSnapshot {
	return structuredClone(snapshot);
}
