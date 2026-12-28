// Provider selection and ordering: all off by default, order defaults to the canonical provider order. Unknown ids
// from an older build are dropped on read; a write refuses them.

import { KNOWN_PROVIDER_IDS, type QuotasSettings } from "./types.ts";

const KNOWN = new Set(KNOWN_PROVIDER_IDS);

export const CANONICAL_ORDER: readonly string[] = KNOWN_PROVIDER_IDS;

export const DEFAULT_SETTINGS: QuotasSettings = {
	enabled: [],
	order: [...CANONICAL_ORDER],
};

/** Keeps known ids only, deduped, in the canonical order. */
export function cleanEnabled(enabled: readonly string[]): string[] {
	const want = new Set(enabled.filter((id) => KNOWN.has(id)));
	return CANONICAL_ORDER.filter((id) => want.has(id));
}

/** Keeps known ids only, deduped, in their given order, with the remaining known ids appended canonically. */
export function cleanOrder(order: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const id of order) {
		if (KNOWN.has(id) && !seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	for (const id of CANONICAL_ORDER) {
		if (!seen.has(id)) out.push(id);
	}
	return out;
}

/** Unknown provider ids in the given lists, in order of appearance. */
export function unknownIds(enabled: readonly string[] = [], order: readonly string[] = []): string[] {
	const unknown: string[] = [];
	for (const id of [...enabled, ...order]) {
		if (!KNOWN.has(id) && !unknown.includes(id)) unknown.push(id);
	}
	return unknown;
}

/** The next settings after a change; left-out fields keep their current value. */
export function applySettings(
	current: QuotasSettings,
	change: { enabled?: readonly string[]; order?: readonly string[] },
): QuotasSettings {
	return {
		enabled: change.enabled !== undefined ? cleanEnabled(change.enabled) : cleanEnabled(current.enabled),
		order: change.order !== undefined ? cleanOrder(change.order) : cleanOrder(current.order),
	};
}
