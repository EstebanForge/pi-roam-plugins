// The agy (Antigravity CLI) model grammar shared by the antigravity-provider plugin and ask-peer: the tier vocabulary
// and order, the tier suffix split, effort-capable families, the hidden-family filter, the pi thinking-level to tier
// mapping and nearest-tier clamping. What differs per consumer (flash/pro families, alias overlay, catalog grouping)
// stays with the consumer.

/** The effort tiers agy accepts after a model slug. */
export type AgyTier = "low" | "medium" | "high" | "xhigh";

export const AGY_TIER_ORDER: readonly AgyTier[] = ["low", "medium", "high", "xhigh"];

export const AGY_TIER_RANK: Record<AgyTier, number> = { low: 0, medium: 1, high: 2, xhigh: 3 };

/** The tier suffix of an agy model slug (`...-low`, `...-medium`, `...-high`, `...-xhigh`). */
export const AGY_TIER_SUFFIX_RE = /-(xhigh|high|medium|low)$/i;

/** Families dropped outright even while `agy models` lists them (the fixed-thinking single slug). */
export const AGY_HIDDEN_FAMILY_RE = /^gpt-oss-/;

/** Whether agy's listing names a family we do not offer. */
export function isHiddenAgyModel(slug: string): boolean {
	return AGY_HIDDEN_FAMILY_RE.test(slug);
}

/** Splits an agy slug into its base and tier suffix; `undefined` when the slug has no tier suffix. */
export function splitAgyTier(slug: string): { readonly base: string; readonly tier: AgyTier } | undefined {
	const match = AGY_TIER_SUFFIX_RE.exec(slug);
	if (match === null || match[1] === undefined) return undefined;
	return { base: slug.slice(0, match.index), tier: match[1] as AgyTier };
}

/** Gemini and Claude bases accept a separate `--effort`, so their tier suffix splits off the slug; other families keep it. */
export function isAgyEffortCapable(base: string): boolean {
	return /^(gemini|claude)-/i.test(base);
}

/** pi's thinking-level vocabulary mapped to an agy tier; unknown values fall to low (agy always thinks something). */
export function agyTierFromLevel(level: string): AgyTier {
	switch (level) {
		case "minimal":
		case "low":
			return "low";
		case "medium":
			return "medium";
		case "high":
		case "xhigh":
		case "max":
			return "high";
		default:
			return "low";
	}
}

/**
 * The available tier nearest in rank to `preferred`. Distance ties (Low/High around Medium) break toward the higher
 * tier, so the greater effort wins when a family lacks the requested tier.
 */
export function nearestAgyTier(available: readonly AgyTier[], preferred: AgyTier): AgyTier {
	if (available.includes(preferred)) return preferred;
	const sorted = [...available].sort((a, b) => {
		const da = Math.abs(AGY_TIER_RANK[a] - AGY_TIER_RANK[preferred]);
		const db = Math.abs(AGY_TIER_RANK[b] - AGY_TIER_RANK[preferred]);
		return da !== db ? da - db : AGY_TIER_RANK[b] - AGY_TIER_RANK[a];
	});
	return sorted[0] ?? preferred;
}
