import type { Api, Model } from "@earendil-works/pi-roam/v1";
import type { DiscoveredAgyModel } from "./acp/models.ts";

/** Attach the discovered CLI metadata so the worker knows supported effort levels. */
export const withRow = (model: Model<Api>, discovered: DiscoveredAgyModel): Model<Api> =>
	({ ...model, compat: { discovered } }) as unknown as Model<Api>;

export const rowOf = (model: Model<Api>): DiscoveredAgyModel | undefined => {
	const compat = (model as unknown as { readonly compat?: { readonly discovered?: DiscoveredAgyModel } }).compat;
	return compat?.discovered;
};
