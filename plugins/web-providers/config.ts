// The web-providers config: the same file the Pi extension uses, `~/.pi/agent/web-providers.json` (`$PI_CODING_AGENT_DIR`
// overrides the folder). `tools` maps search, contents, answer and research to a provider id; `providers` holds each
// provider's credentials, baseUrl and default options; `settings` holds the request policy.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Capability = "search" | "contents" | "answer" | "research";
export const CAPABILITIES: readonly Capability[] = ["search", "contents", "answer", "research"];

export type JsonObject = Record<string, unknown>;

export type ProviderConfig = {
	credentials?: Record<string, string>;
	baseUrl?: string;
	options?: Partial<Record<Capability, JsonObject>>;
	settings?: Partial<ExecutionSettings>;
};

export type ExecutionSettings = {
	requestTimeoutMs: number;
	retryCount: number;
	retryDelayMs: number;
	researchTimeoutMs: number;
	researchPollIntervalMs: number;
};

export type WebProvidersConfig = {
	tools: Partial<Record<Capability, string>>;
	providers: Record<string, ProviderConfig>;
	settings?: Partial<ExecutionSettings>;
};

export const DEFAULT_SETTINGS: ExecutionSettings = {
	requestTimeoutMs: 30_000,
	retryCount: 3,
	retryDelayMs: 2_000,
	researchTimeoutMs: 1_800_000,
	researchPollIntervalMs: 3_000,
};

export function configPath(): string {
	const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
	return join(dir, "web-providers.json");
}

function asObject(value: unknown): JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonObject) : {};
}

function readNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function loadConfig(path: string = configPath()): WebProvidersConfig {
	if (!existsSync(path)) return { tools: {}, providers: {} };
	let raw: JsonObject;
	try {
		raw = asObject(JSON.parse(readFileSync(path, "utf-8")));
	} catch {
		return { tools: {}, providers: {} };
	}
	const toolsRaw = asObject(raw.tools);
	const tools: Partial<Record<Capability, string>> = {};
	for (const capability of CAPABILITIES) {
		const value = toolsRaw[capability];
		if (typeof value === "string" && value.trim() !== "") tools[capability] = value.trim();
	}
	const providersRaw = asObject(raw.providers);
	const providers: Record<string, ProviderConfig> = {};
	for (const [id, value] of Object.entries(providersRaw)) {
		const entry = asObject(value);
		const credentials: Record<string, string> = {};
		for (const [key, ref] of Object.entries(asObject(entry.credentials))) {
			if (typeof ref === "string" && ref !== "") credentials[key] = ref;
		}
		const options: Partial<Record<Capability, JsonObject>> = {};
		for (const capability of CAPABILITIES) {
			const option = entry.options === undefined ? undefined : asObject(entry.options)[capability];
			if (typeof option === "object" && option !== null) options[capability] = asObject(option);
		}
		providers[id] = {
			credentials,
			...(typeof entry.baseUrl === "string" && entry.baseUrl !== "" ? { baseUrl: entry.baseUrl } : {}),
			...(Object.keys(options).length > 0 ? { options } : {}),
			...(entry.settings !== undefined ? { settings: readSettings(asObject(entry.settings)) } : {}),
		};
	}
	const settingsRaw = asObject(raw.settings);
	return { tools, providers, ...(Object.keys(settingsRaw).length > 0 ? { settings: readSettings(settingsRaw) } : {}) };
}

function readSettings(raw: JsonObject): Partial<ExecutionSettings> {
	const settings: Partial<ExecutionSettings> = {};
	for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ExecutionSettings)[]) {
		const value = raw[key];
		if (typeof value === "number" && Number.isFinite(value) && value >= 0) settings[key] = value;
	}
	return settings;
}

/** The request policy for `provider`: the shared settings overridden by the provider's own. */
export function executionSettings(config: WebProvidersConfig, provider: ProviderConfig | undefined): ExecutionSettings {
	return {
		requestTimeoutMs: provider?.settings?.requestTimeoutMs ?? config.settings?.requestTimeoutMs ?? DEFAULT_SETTINGS.requestTimeoutMs,
		retryCount: provider?.settings?.retryCount ?? config.settings?.retryCount ?? DEFAULT_SETTINGS.retryCount,
		retryDelayMs: provider?.settings?.retryDelayMs ?? config.settings?.retryDelayMs ?? DEFAULT_SETTINGS.retryDelayMs,
		researchTimeoutMs: provider?.settings?.researchTimeoutMs ?? config.settings?.researchTimeoutMs ?? DEFAULT_SETTINGS.researchTimeoutMs,
		researchPollIntervalMs: provider?.settings?.researchPollIntervalMs ?? config.settings?.researchPollIntervalMs ?? DEFAULT_SETTINGS.researchPollIntervalMs,
	};
}
