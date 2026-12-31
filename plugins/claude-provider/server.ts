// The Claude plugin on the server: the model provider kind (`estebanforge.claudeprovider.models`), whose models and
// status come from a check of the Claude Code ACP adapter (`claude-agent-acp`). The shared ACP provider facet owns the
// wiring; this plugin supplies its adapter, discovery, model mapping and wording.

import { arr, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { defineAcpProviderFacet } from "@estebanforge/pi-roam-acp-core/provider-server";
import { claudeAdapter, discoverClaude } from "./acp/adapter.ts";
import { type DiscoveredClaudeModel, modelFromDiscovery } from "./acp/models.ts";
import { About, ClaudeModels, CliStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { claudePlugin } from "./plugin.ts";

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
	plugin: claudePlugin,
	modelsKind: ClaudeModels,
	schemas: { cliStatus: CliStatus, about: About, discovered: Discovered },
	providerType: "claude",
	providerName: "Claude",
	promptBudgetBytes: claudeAdapter.promptBudgetBytes,
	source: "Claude Code",
	missingText: "the Claude Code ACP adapter was not found.",
	loginText: "run `claude auth login` in a terminal to sign in.",
	checkingText: "still checking the adapter.",
	messages: {
		missing: messages.message("missing"),
		loggedOut: messages.message("loggedOut"),
		checking: messages.message("checking"),
		unknown: (detail) => messages.message("unknown", detail),
		noSignIn: messages.message("noSignIn"),
		othersHere: messages.message("othersHere"),
	},
	catalog: { provider: "anthropic" },
	discover: async () => discoverClaude(process.env),
	toStored: (model: DiscoveredClaudeModel): Static<typeof Discovered> => ({
		id: model.id,
		name: model.name,
		description: model.description,
		configValue: model.configValue,
		contextWindow: String(model.contextWindow),
		efforts: [...model.efforts],
		defaultEffort: model.defaultEffort ?? "",
	}),
	fromStored: (model: Static<typeof Discovered>): DiscoveredClaudeModel => ({
		id: model.id,
		name: model.name,
		description: model.description,
		configValue: model.configValue,
		contextWindow: Number(model.contextWindow) || 200_000,
		efforts: model.efforts as DiscoveredClaudeModel["efforts"],
		defaultEffort: model.defaultEffort ? (model.defaultEffort as DiscoveredClaudeModel["defaultEffort"]) : undefined,
	}),
	modelFromDiscovery,
});
