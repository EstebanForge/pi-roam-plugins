// The discovered model row attached to a pi-ai model so the worker can read its config value and effort levels. This
// entry has no runtime imports, so both the server and the worker facets can use it without crossing sides.

import type { Api, Model } from "@earendil-works/pi-roam/v1";

/** A discovered model row attached to the pi-ai model. */
export function withDiscoveredRow<D>(model: Model<Api>, discovered: D): Model<Api> {
	return { ...model, compat: { discovered } } as unknown as Model<Api>;
}

/** The discovered model row attached by `withDiscoveredRow`. */
export function discoveredRow<D>(model: Model<Api>): D | undefined {
	const compat = (model as unknown as { readonly compat?: { readonly discovered?: D } }).compat;
	return compat?.discovered;
}
