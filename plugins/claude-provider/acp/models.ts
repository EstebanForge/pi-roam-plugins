// Model catalog for the Claude provider: read from the adapter's `session/new` config options (the `model` and
// `effort` selects) and mapped to Pi Roam's model list.

import type { Api, Model } from "@earendil-works/pi-roam/v1";

/** Pi Roam's thinking levels (the reasoning option of a model call). */
type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

import type { AcpConfigOption } from "@estebanforge/pi-roam-acp-core/client";

export const PROVIDER_ID = "claude";
export const API_ID = "claude-acp" as Api;

export type ClaudeEffort = "low" | "medium" | "high" | "xhigh" | "max";

export const CLAUDE_EFFORT_ORDER: readonly ClaudeEffort[] = ["low", "medium", "high", "xhigh", "max"];

const EFFORT_SET = new Set<string>(CLAUDE_EFFORT_ORDER);

/** One model the adapter offers, with the config value it takes and its context window. */
export interface DiscoveredClaudeModel {
	id: string;
	name: string;
	description: string;
	/** The value the adapter's `model` config option takes (for example `opus[1m]`). */
	configValue: string;
	contextWindow: number;
	efforts: ClaudeEffort[];
	defaultEffort?: ClaudeEffort;
}

export interface ClaudeCatalog {
	models: DiscoveredClaudeModel[];
	efforts: ClaudeEffort[];
	defaultEffort?: ClaudeEffort;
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

/** The model id of an adapter config value: `opus[1m]` → `opus`; `sonnet` stays `sonnet`. */
export function modelIdOf(configValue: string): string {
	return configValue.replace(/\[1m\]$/i, "");
}

/** The context window an adapter model value declares: 1M when marked `[1m]`, else 200k. */
export function contextWindowOf(configValue: string): number {
	return /\[1m\]$/i.test(configValue) ? 1_000_000 : 200_000;
}

/** Reads the adapter's config options (`model` and `effort` selects) as the Claude model catalog. */
export function parseClaudeCatalog(configOptions: readonly AcpConfigOption[]): ClaudeCatalog {
	const modelOption = configOptions.find((option) => option.id === "model");
	const effortOption = configOptions.find((option) => option.id === "effort");
	const efforts = choicesOf(effortOption)
		.map((choice) => choice.value)
		.filter((value): value is ClaudeEffort => EFFORT_SET.has(value));
	const currentEffort = effortOption?.currentValue;
	const defaultEffort =
		currentEffort !== undefined && EFFORT_SET.has(currentEffort)
			? (currentEffort as ClaudeEffort)
			: efforts.includes("medium")
				? "medium"
				: efforts[0];
	const models: DiscoveredClaudeModel[] = [];
	for (const choice of choicesOf(modelOption)) {
		// `default` is the adapter's "recommended" alias of a concrete model; the picker lists the concrete ones.
		if (choice.value === "default") continue;
		const id = modelIdOf(choice.value);
		if (id === "" || models.some((model) => model.id === id)) continue;
		models.push({
			id,
			name: choice.name ?? id,
			description: choice.description ?? "",
			configValue: choice.value,
			contextWindow: contextWindowOf(choice.value),
			efforts: [...efforts],
			...(defaultEffort === undefined ? {} : { defaultEffort }),
		});
	}
	return { models, efforts, ...(defaultEffort === undefined ? {} : { defaultEffort }) };
}

/** Maps a Pi Roam thinking level to one of the adapter's effort values. */
export function toClaudeEffort(
	reasoning: ThinkingLevel | undefined,
	efforts: readonly ClaudeEffort[],
	defaultEffort?: ClaudeEffort,
): ClaudeEffort | undefined {
	if (efforts.length === 0) return undefined;
	let candidate: ClaudeEffort;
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
	const index = CLAUDE_EFFORT_ORDER.indexOf(candidate);
	for (let i = index; i < CLAUDE_EFFORT_ORDER.length; i++) {
		const level = CLAUDE_EFFORT_ORDER[i];
		if (level && efforts.includes(level)) return level;
	}
	for (let i = index - 1; i >= 0; i--) {
		const level = CLAUDE_EFFORT_ORDER[i];
		if (level && efforts.includes(level)) return level;
	}
	return defaultEffort && efforts.includes(defaultEffort) ? defaultEffort : efforts[0];
}

/** The pi-ai model for a discovered Claude model. */
export function modelFromDiscovery(row: DiscoveredClaudeModel): Model<Api> {
	return {
		id: row.id,
		name: row.name,
		api: API_ID,
		provider: PROVIDER_ID,
		baseUrl: "acp://claude",
		reasoning: row.efforts.length > 0,
		// Every discovered model is multimodal: the provider accepts image prompt blocks.
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: row.contextWindow,
		maxTokens: 64_000,
	};
}
