import type { Api, Model } from "@earendil-works/pi-roam/v1";
import type { DiscoveredClaudeModel } from "./acp/models.ts";

/** Attach the discovered adapter metadata so the worker knows the config value and effort levels. */
export const withRow = (model: Model<Api>, discovered: DiscoveredClaudeModel): Model<Api> =>
	({ ...model, compat: { discovered } }) as unknown as Model<Api>;

export const rowOf = (model: Model<Api>): DiscoveredClaudeModel | undefined => {
	const compat = (model as unknown as { readonly compat?: { readonly discovered?: DiscoveredClaudeModel } }).compat;
	return compat?.discovered;
};
