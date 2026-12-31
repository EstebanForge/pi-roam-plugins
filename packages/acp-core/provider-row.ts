// The discovered model row attached to a pi-ai model so the worker can read its config value and effort levels. This
// entry has no runtime imports, so both the server and the worker facets can use it without crossing sides.

import type { Api, Model } from "@earendil-works/pi-roam/v1";

/** A discovered model row attached to the pi-ai model. */
export function withDiscoveredRow<D>(model: Model<Api>, discovered: D, promptBudgetBytes?: number): Model<Api> {
	const compat = (model as unknown as { readonly compat?: Record<string, unknown> }).compat;
	return {
		...model,
		compat: {
			...compat,
			discovered,
			// The flattened prompt's byte cap: a caller that sizes its own prompt (observational memory) reads this so it
			// never sends a prompt the text-only path would clip.
			...(promptBudgetBytes === undefined ? {} : { promptBudgetBytes }),
		},
	} as unknown as Model<Api>;
}

/** The discovered model row attached by `withDiscoveredRow`. */
export function discoveredRow<D>(model: Model<Api>): D | undefined {
	const compat = (model as unknown as { readonly compat?: { readonly discovered?: D } }).compat;
	return compat?.discovered;
}

/** The flattened-prompt byte cap a provider declared on `model` (`undefined` when it declared none). */
export function promptBudgetBytesRow(model: Model<Api> | undefined): number | undefined {
	const compat = (model as unknown as { readonly compat?: { readonly promptBudgetBytes?: unknown } } | undefined)?.compat;
	const value = compat?.promptBudgetBytes;
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}
