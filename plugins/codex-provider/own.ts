import type { Api, Model } from "@earendil-works/pi-roam/v1";
import type { DiscoveredCodexModel } from "./acp/models.ts";

/** Attach the discovered adapter metadata so the worker knows the config value and effort levels. */
export const withRow = (model: Model<Api>, discovered: DiscoveredCodexModel): Model<Api> =>
	({ ...model, compat: { discovered } }) as unknown as Model<Api>;

export const rowOf = (model: Model<Api>): DiscoveredCodexModel | undefined => {
	const compat = (model as unknown as { readonly compat?: { readonly discovered?: DiscoveredCodexModel } }).compat;
	return compat?.discovered;
};
