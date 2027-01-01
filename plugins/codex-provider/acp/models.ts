// Model catalog for the Codex provider: read from the adapter's `session/new` config options (the `model` and
// `reasoning_effort` selects) and mapped to Pi Roam's model list.

import type { Api, Model } from "@earendil-works/pi-roam/v1";
import type { AcpConfigOption } from "@estebanforge/pi-roam-acp-core/client";

/** Pi Roam's thinking levels (the reasoning option of a model call). */
type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export const PROVIDER_ID = "codex";
export const API_ID = "codex-acp" as Api;

export type CodexEffort = "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent";

export const CODEX_EFFORT_ORDER: readonly CodexEffort[] = [
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
	"ultra",
	"persistent",
];
const EFFORT_RANK: Record<CodexEffort, number> = {
	low: 0,
	medium: 1,
	high: 2,
	xhigh: 3,
	max: 4,
	ultra: 5,
	persistent: 6,
};
const EFFORT_SET = new Set<string>(CODEX_EFFORT_ORDER);

/** The context window the Codex models list today (gpt-6 family); the adapter's select does not carry one. */
const DEFAULT_CONTEXT_WINDOW = 272_000;

/** One model the adapter offers, with the config value it takes and its reasoning levels. */
export interface DiscoveredCodexModel {
	id: string;
	name: string;
	description: string;
	/** The value the adapter's `model` config option takes (for example `gpt-6-luna`). */
	configValue: string;
	contextWindow: number;
	efforts: CodexEffort[];
	defaultEffort?: CodexEffort;
}

export interface CodexCatalog {
	models: DiscoveredCodexModel[];
	efforts: CodexEffort[];
	defaultEffort?: CodexEffort;
}

/** One option of an ACP select config option. */
export interface ConfigOptionChoice {
	value: string;
	name?: string;
	description?: string;
}

/** The choices of a select config option (`options` may be objects or plain strings). */
export function choicesOf(option: AcpConfigOption | undefined): ConfigOptionChoice[] {
	if (option === undefined || !Array.isArray(option.options)) return [];
	const choices: ConfigOptionChoice[] = [];
	for (const raw of option.options as unknown[]) {
		if (typeof raw === "string") {
			choices.push({ value: raw });
		} else if (typeof raw === "object" && raw !== null) {
			const entry = raw as { value?: unknown; name?: unknown; description?: unknown };
			if (typeof entry.value !== "string") continue;
			choices.push({
				value: entry.value,
				...(typeof entry.name === "string" ? { name: entry.name } : {}),
				...(typeof entry.description === "string" ? { description: entry.description } : {}),
			});
		}
	}
	return choices;
}

/** Reads the adapter's config options (`model` and `reasoning_effort` selects) as the Codex model catalog. */
export function parseCodexCatalog(configOptions: readonly AcpConfigOption[]): CodexCatalog {
	const modelOption = configOptions.find((option) => option.id === "model");
	const effortOption = configOptions.find((option) => option.id === "reasoning_effort");
	const efforts = choicesOf(effortOption)
		.map((choice) => choice.value)
		.filter((value): value is CodexEffort => EFFORT_SET.has(value));
	const currentEffort = effortOption?.currentValue;
	const defaultEffort =
		currentEffort !== undefined && EFFORT_SET.has(currentEffort)
			? (currentEffort as CodexEffort)
			: efforts.includes("medium")
				? "medium"
				: efforts[0];
	const models: DiscoveredCodexModel[] = [];
	for (const choice of choicesOf(modelOption)) {
		if (choice.value === "" || models.some((model) => model.id === choice.value)) continue;
		models.push({
			id: choice.value,
			name: choice.name ?? choice.value,
			description: choice.description ?? "",
			configValue: choice.value,
			contextWindow: DEFAULT_CONTEXT_WINDOW,
			efforts: [...efforts],
			...(defaultEffort === undefined ? {} : { defaultEffort }),
		});
	}
	return { models, efforts, ...(defaultEffort === undefined ? {} : { defaultEffort }) };
}

/** Maps a Pi Roam thinking level to one of the adapter's reasoning efforts, clamped to what the model offers. */
export function toCodexEffort(
	reasoning: ThinkingLevel | undefined,
	efforts: readonly CodexEffort[],
	defaultEffort?: CodexEffort,
): CodexEffort | undefined {
	if (efforts.length === 0) return undefined;
	let candidate: CodexEffort | undefined;
	switch (reasoning) {
		case "minimal":
		case "low":
			candidate = "low";
			break;
		case "medium":
			candidate = "medium";
			break;
		case "high":
			candidate = "high";
			break;
		case "xhigh":
			candidate = "xhigh";
			break;
		case "max":
			candidate = "max";
			break;
		default:
			if (defaultEffort && efforts.includes(defaultEffort)) return defaultEffort;
			return undefined;
	}
	if (efforts.includes(candidate)) return candidate;
	const i = EFFORT_RANK[candidate];
	for (let j = i; j < CODEX_EFFORT_ORDER.length; j++) {
		const level = CODEX_EFFORT_ORDER[j];
		if (level && efforts.includes(level)) return level;
	}
	for (let j = i - 1; j >= 0; j--) {
		const level = CODEX_EFFORT_ORDER[j];
		if (level && efforts.includes(level)) return level;
	}
	return defaultEffort && efforts.includes(defaultEffort) ? defaultEffort : efforts[0];
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * Maps every Pi Roam thinking level to the effort the model offers, null when it does not: Pi Roam hides xhigh and
 * max unless the map lists them, so the adapter's full effort list must be spelled out here.
 */
function thinkingLevelMapOf(efforts: readonly CodexEffort[]): NonNullable<Model<Api>["thinkingLevelMap"]> {
	const map: Record<string, string | null> = {};
	for (const level of THINKING_LEVELS) map[level] = efforts.includes(level as CodexEffort) ? level : null;
	return map as NonNullable<Model<Api>["thinkingLevelMap"]>;
}

export function modelFromDiscovery(row: DiscoveredCodexModel): Model<Api> {
	return {
		id: row.id,
		name: row.name,
		api: API_ID,
		provider: PROVIDER_ID,
		baseUrl: "acp://codex",
		reasoning: row.efforts.length > 0,
		...(row.efforts.length > 0 ? { thinkingLevelMap: thinkingLevelMapOf(row.efforts) } : {}),
		// Every discovered model is multimodal: the provider accepts image prompt blocks.
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: row.contextWindow,
		maxTokens: 128_000,
	};
}
