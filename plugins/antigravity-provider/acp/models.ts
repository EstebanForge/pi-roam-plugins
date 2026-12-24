import type { Api, Model, ThinkingLevel } from "@earendil-works/pi-roam/v1";

export const PROVIDER_ID = "antigravity";
export const API_ID = "antigravity-acp" as Api;

export type AgyEffort = "low" | "medium" | "high" | "xhigh";

export const AGY_EFFORT_ORDER: readonly AgyEffort[] = ["low", "medium", "high", "xhigh"];
const EFFORT_RANK: Record<AgyEffort, number> = { low: 0, medium: 1, high: 2, xhigh: 3 };
const EFFORT_SUFFIX_RE = /^(.+)-(low|medium|high|xhigh)$/;
const MODEL_LINE_RE = /^[A-Za-z0-9][A-Za-z0-9._]*-[A-Za-z0-9._-]*$/;
const EFFORT_CAPABLE_FAMILIES: readonly RegExp[] = [/^gemini-/, /^claude-/];
const HIDDEN_FAMILY_RE = /^gpt-oss-/;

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

function isEffortCapable(base: string): boolean {
	return EFFORT_CAPABLE_FAMILIES.some((re) => re.test(base));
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
		if (HIDDEN_FAMILY_RE.test(slug)) continue;
		const label = (parts.slice(1).join(" ") || slug).trim();

		const match = EFFORT_SUFFIX_RE.exec(slug);
		if (match && match[1] && match[2] && isEffortCapable(match[1])) {
			const base = match[1];
			const effort = match[2] as AgyEffort;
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
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: defaultContextWindow(row.id),
		maxTokens: defaultMaxTokens(row.id),
	};
}
