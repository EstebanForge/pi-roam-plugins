// The Antigravity plugin on the server: the model provider kind (`estebanforge.antigravityprovider.models`), whose
// models and status come from a check of the `agy` command. The shared ACP provider facet owns the wiring; this plugin
// supplies its adapter, discovery, model mapping, shell-variable followers and wording.

import { arr, constant, obj, type Static, str } from "@earendil-works/pi-roam/v1";
import { ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import { defineAcpProviderFacet } from "@estebanforge/pi-roam-acp-core/provider-server";
import { agyAdapter } from "./acp/adapter.ts";
import { discoverAgyModels, getAgyStatus } from "./acp/cli.ts";
import { type DiscoveredAgyModel, modelFromDiscovery } from "./acp/models.ts";
import { About, AntigravityModels, CliStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

const VARIABLES: string[] = ["PATH", "AGY_BIN"];

const Discovered = obj({
	id: str(),
	name: str(),
	efforts: arr(str()),
	defaultEffort: str(),
	family: str(),
});

export default defineAcpProviderFacet({
	plugin: antigravityPlugin,
	modelsKind: AntigravityModels,
	schemas: { cliStatus: CliStatus, about: About, discovered: Discovered },
	providerType: "antigravity",
	providerName: "Antigravity",
	promptBudgetBytes: agyAdapter.promptBudgetBytes,
	source: "Antigravity",
	missingText: "agy was not found on PATH.",
	loginText: "run `agy` in a terminal to sign in.",
	checkingText: "still checking the agy command.",
	messages: {
		missing: messages.message("missing"),
		loggedOut: messages.message("loggedOut"),
		checking: messages.message("checking"),
		unknown: (detail) => messages.message("unknown", detail),
		noSignIn: messages.message("noSignIn"),
		othersHere: messages.message("othersHere"),
	},
	catalog: { provider: "google" },
	env: true,
	discover: async (env) => {
		const statusRun = await getAgyStatus(env);
		if (statusRun.state !== "ready") {
			return {
				status: { state: statusRun.state, detail: statusRun.detail },
				models: [],
				version: statusRun.version,
				command: statusRun.command,
				env,
			};
		}
		const discovery = await discoverAgyModels(statusRun.command, env);
		return {
			status: { state: discovery.state, detail: discovery.detail },
			models: discovery.models,
			version: statusRun.version,
			command: statusRun.command,
			env,
		};
	},
	toStored: (model: DiscoveredAgyModel): Static<typeof Discovered> => ({
		id: model.id,
		name: model.name,
		efforts: [...model.efforts],
		defaultEffort: model.defaultEffort ?? "",
		family: model.family,
	}),
	fromStored: (model: Static<typeof Discovered>): DiscoveredAgyModel => ({
		id: model.id,
		name: model.name,
		efforts: model.efforts as DiscoveredAgyModel["efforts"],
		defaultEffort: model.defaultEffort ? (model.defaultEffort as DiscoveredAgyModel["defaultEffort"]) : undefined,
		family: model.family,
	}),
	modelFromDiscovery,
	setup: ({ self, env, runCheck }) => {
		self.contribute(ShellVariableFollowers, [
			{
				follower: antigravityPlugin.id("variables"),
				names: constant(VARIABLES),
				changed: async (name, value, ctx) => {
					const current = env();
					if (value === undefined) delete current[name];
					else current[name] = value;
					await runCheck(ctx);
				},
				notFollowed: async (_names, ctx) => {
					await runCheck(ctx);
				},
			},
		]);
	},
});
