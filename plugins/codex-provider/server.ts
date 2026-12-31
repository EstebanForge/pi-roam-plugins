// The Codex plugin on the server: the model provider kind (`estebanforge.codexprovider.models`), whose models and
// status come from a check of the Codex ACP adapter (`codex-acp`). The shared ACP provider facet owns the wiring; this
// plugin supplies its adapter, discovery, model mapping and wording.

import { arr, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { defineAcpProviderFacet } from "@estebanforge/pi-roam-acp-core/provider-server";
import { codexAdapter, discoverCodex } from "./acp/adapter.ts";
import { type DiscoveredCodexModel, modelFromDiscovery } from "./acp/models.ts";
import { About, CliStatus, CodexModels } from "./contract.ts";
import { messages } from "./messages.ts";
import { codexPlugin } from "./plugin.ts";

const Discovered = obj({
	id: str(),
	name: str(),
	description: str(),
	configValue: str(),
	contextWindow: str(),
	efforts: arr(str()),
	defaultEffort: str(),
});

export default defineAcpProviderFacet({
	plugin: codexPlugin,
	modelsKind: CodexModels,
	schemas: { cliStatus: CliStatus, about: About, discovered: Discovered },
	providerType: "codex",
	providerName: "Codex",
	promptBudgetBytes: codexAdapter.promptBudgetBytes,
	source: "Codex",
	missingText: "the Codex ACP adapter was not found.",
	loginText: "run `codex login` in a terminal to sign in.",
	checkingText: "still checking the adapter.",
	messages: {
		missing: messages.message("missing"),
		loggedOut: messages.message("loggedOut"),
		checking: messages.message("checking"),
		unknown: (detail) => messages.message("unknown", detail),
		noSignIn: messages.message("noSignIn"),
		othersHere: messages.message("othersHere"),
	},
	catalog: { provider: "openai" },
	discover: async () => discoverCodex(process.env),
	toStored: (model: DiscoveredCodexModel): Static<typeof Discovered> => ({
		id: model.id,
		name: model.name,
		description: model.description,
		configValue: model.configValue,
		contextWindow: String(model.contextWindow),
		efforts: [...model.efforts],
		defaultEffort: model.defaultEffort ?? "",
	}),
	fromStored: (model: Static<typeof Discovered>): DiscoveredCodexModel => ({
		id: model.id,
		name: model.name,
		description: model.description,
		configValue: model.configValue,
		contextWindow: Number(model.contextWindow) || 200_000,
		efforts: model.efforts as DiscoveredCodexModel["efforts"],
		defaultEffort: model.defaultEffort ? (model.defaultEffort as DiscoveredCodexModel["defaultEffort"]) : undefined,
	}),
	modelFromDiscovery,
});
