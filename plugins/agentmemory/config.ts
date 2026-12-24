// The agentmemory settings, their defaults, and the endpoint defaults (`AGENTMEMORY_URL`, `AGENTMEMORY_SECRET`).

export interface AgentMemorySettings {
	autostart: boolean;
	npxFallback: boolean;
	autoRecall: boolean;
	recallLimit: number;
	observe: boolean;
}

export const DEFAULTS: AgentMemorySettings = {
	autostart: false,
	npxFallback: true,
	autoRecall: true,
	recallLimit: 5,
	observe: true,
};

export const DEFAULT_URL = "http://localhost:3111";
export const PROBE_TIMEOUT_MS = 5_000;
export const CALL_TIMEOUT_MS = 20_000;
export const RETRY_HINT = "Retry once; if it fails again, tell the human.";

export function baseUrl(): string {
	return normalizeBaseUrl(process.env.AGENTMEMORY_URL || DEFAULT_URL);
}

export function secret(): string | undefined {
	const value = process.env.AGENTMEMORY_SECRET;
	return typeof value === "string" && value !== "" ? value : undefined;
}

export function normalizeBaseUrl(url: string): string {
	return url.replace(/\/+$/, "");
}
