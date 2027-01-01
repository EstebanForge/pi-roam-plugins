import type { Api, Model } from "@earendil-works/pi-roam/v1";
import {
	AGY_TIER_ORDER,
	AGY_TIER_RANK,
	type AgyTier,
	isAgyEffortCapable,
	isHiddenAgyModel,
	splitAgyTier,
} from "@estebanforge/pi-roam-agy-models";

/** Pi Roam's thinking levels (the reasoning option of a model call). */
type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export const PROVIDER_ID = "antigravity";
export const API_ID = "antigravity-acp" as Api;

export type AgyEffort = AgyTier;

export const AGY_EFFORT_ORDER: readonly AgyEffort[] = AGY_TIER_ORDER;
const EFFORT_RANK = AGY_TIER_RANK;
const MODEL_LINE_RE = /^[A-Za-z0-9][A-Za-z0-9._]*-[A-Za-z0-9._-]*$/;

export interface DiscoveredAgyModel {
	id: string;
	name: string;
	efforts: AgyEffort[];
	defaultEffort?: AgyEffort;
	family: string;
}

export function toAgyEffort(
	reasoning: ThinkingLevel | undefined,
	efforts: readonly AgyEffort[],
	defaultEffort?: AgyEffort,
): AgyEffort | undefined {
	if (efforts.length === 0) return undefined;
	let candidate: AgyEffort;
	switch (reasoning) {
		case "minimal":
		case "low":
			candidate = "low";
			break;
		case "medium":
			candidate = "medium";
			break;
		case "xhigh":
			candidate = "xhigh";
			break;
		case "high":
		case "max":
			candidate = "high";
			break;
		default:
			if (defaultEffort && efforts.includes(defaultEffort)) return defaultEffort;
			return undefined;
	}
	if (efforts.includes(candidate)) return candidate;
	const i = AGY_EFFORT_ORDER.indexOf(candidate);
	for (let j = i; j < AGY_EFFORT_ORDER.length; j++) {
		const level = AGY_EFFORT_ORDER[j];
		if (level && efforts.includes(level)) return level;
	}
	for (let j = i - 1; j >= 0; j--) {
		const level = AGY_EFFORT_ORDER[j];
		if (level && efforts.includes(level)) return level;
	}
	return defaultEffort && efforts.includes(defaultEffort) ? defaultEffort : efforts[0];
}

function stripEffortSuffix(label: string): string {
	return label.replace(/\s*\((?:Low|Medium|High|XHigh)\)\s*$/i, "").trim();
}

function familyOf(slug: string): string {
	if (slug.startsWith("claude-")) return "claude";
	if (slug.startsWith("gemini-")) return "gemini";
	return "other";
}

/** Parse `agy models` stdout into collapsed, picker-ready model entries. */
export function parseAgyModels(stdout: string): DiscoveredAgyModel[] {
	const grouped = new Map<string, { name: string; efforts: Set<AgyEffort>; order: number }>();
	const standalone: DiscoveredAgyModel[] = [];
	let order = 0;

	for (const rawLine of stdout.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		const parts = line.split(/\t+|\s{2,}/);
		const slug = (parts[0] ?? "").trim();
		if (!MODEL_LINE_RE.test(slug)) continue;
		if (isHiddenAgyModel(slug)) continue;
		const label = (parts.slice(1).join(" ") || slug).trim();

		const match = splitAgyTier(slug);
		if (match && isAgyEffortCapable(match.base)) {
			const base = match.base;
			const effort = match.tier;
			const existing = grouped.get(base);
			if (existing) {
				existing.efforts.add(effort);
			} else {
				grouped.set(base, {
					name: stripEffortSuffix(label) || base,
					efforts: new Set([effort]),
					order: order++,
				});
			}
			continue;
		}
		standalone.push({ id: slug, name: label, efforts: [], family: familyOf(slug) });
	}

	const collapsed = [...grouped.entries()]
		.sort(([, a], [, b]) => a.order - b.order)
		.map(([id, info]): DiscoveredAgyModel => {
			const efforts = [...info.efforts].sort((a, b) => EFFORT_RANK[a] - EFFORT_RANK[b]);
			const defaultEffort = efforts.includes("medium") ? "medium" : efforts[efforts.length - 1];
			return {
				id,
				name: info.name,
				efforts,
				defaultEffort,
				family: familyOf(id),
			};
		});

	return [...collapsed, ...standalone];
}

function defaultContextWindow(id: string): number {
	if (id.startsWith("claude-")) return 200_000;
	return 1_000_000;
}

function defaultMaxTokens(id: string): number {
	if (id.startsWith("claude-")) return 64_000;
	return 65_536;
}

export function modelFromDiscovery(row: DiscoveredAgyModel): Model<Api> {
	return {
		id: row.id,
		name: row.name,
		api: API_ID,
		provider: PROVIDER_ID,
		baseUrl: "acp://antigravity",
		reasoning: row.efforts.length > 0,
		// Every discovered model is multimodal: the provider accepts image prompt blocks.
		input: ["text", "image"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: defaultContextWindow(row.id),
		maxTokens: defaultMaxTokens(row.id),
	};
}
