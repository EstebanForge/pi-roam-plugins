// The quota shapes shared by the server fetchers, the cached snapshot and the page. Field names follow the pi-couch
// wire format (snake_case) the fetchers were ported from.

/** One provider the quotas service knows how to fetch. */
export interface ProviderInfo {
	readonly id: string;
	readonly name: string;
}

/** Supported providers, in canonical display order. */
export const SUPPORTED_PROVIDERS: readonly ProviderInfo[] = [
	{ id: "claude", name: "Claude" },
	{ id: "codex", name: "Codex" },
	{ id: "copilot", name: "GitHub Copilot" },
	{ id: "antigravity", name: "Antigravity" },
	{ id: "zai", name: "Zai GLM" },
	{ id: "minimax", name: "MiniMax" },
	{ id: "fireworks", name: "Fireworks Nexus" },
];

export const KNOWN_PROVIDER_IDS: readonly string[] = SUPPORTED_PROVIDERS.map((p) => p.id);

/** One limit window (session, daily, weekly, monthly) of a provider. */
export interface WindowQuota {
	label: string;
	/** Percent used, 0 to 100. */
	percent: number;
	used?: number;
	limit?: number;
	/** "requests", "tokens", "%" */
	unit: string;
	/** ISO timestamp when this window resets; omitted when unknown. */
	resets_at?: string;
	/** Window length in seconds; omitted when unknown. The page needs it to project consumption pace. */
	period_seconds?: number;
	/** Human readable remaining or balance. */
	remaining?: string;
}

/** Normalized quota and limits for one AI provider. */
export interface ProviderQuota {
	id: string;
	name: string;
	plan: string;
	windows: WindowQuota[];
	updated_at: string;
	error?: string;
}

/** What the page reads: the fetched providers and when they were fetched. */
export interface QuotasSnapshot {
	providers: ProviderQuota[];
	updated_at: string;
	/** The server is revalidating a stale snapshot in the background. */
	refreshing?: boolean;
}

/** Effective settings at a workspace: enabled provider ids and their display order. */
export type QuotasSettings = {
	enabled: string[];
	order: string[];
};

/** One provider fetcher: a quota card with its error filled in, never a rejection. */
export type QuotaFetcher = () => Promise<ProviderQuota>;

/** What the page's state route answers: the provider catalog, effective settings and the cached snapshot. */
export interface QuotasStateResponse {
	readonly providers: readonly ProviderInfo[];
	readonly enabled: string[];
	readonly order: string[];
	readonly thing: string | null;
	readonly snapshot: QuotasSnapshot;
}
