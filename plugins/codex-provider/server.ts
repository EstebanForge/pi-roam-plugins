// The Codex plugin on the server: the model provider kind (`estebanforge.codexprovider.models`), whose models and status
// come from a check of the Codex ACP adapter (`codex-acp`).

import {
	arr,
	type Ctx,
	defineFacet,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	invalid,
	type JsonValue,
	type MessageData,
	method,
	NO_TIME,
	nul,
	obj,
	type PiRoamPrincipal,
	PluginError,
	reportError,
	type Static,
	str,
	unknown,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_PROMPT_CACHE,
	ModelId,
	type ModelInfo,
	type ModelProviderInfo,
	ModelsRefreshedAt,
	PromptCache,
	type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { discoverCodex } from "./acp/adapter.ts";
import { type DiscoveredCodexModel, modelFromDiscovery } from "./acp/models.ts";
import { About, CodexModels, CliStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { withRow } from "./own.ts";
import { codexPlugin } from "./plugin.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

const Discovered = obj({
	id: str(),
	name: str(),
	description: str(),
	configValue: str(),
	contextWindow: str(),
	efforts: arr(str()),
	defaultEffort: str(),
});

const FoundNow = obj({
	status: CliStatus,
	models: arr(Discovered),
	at: EpochMs,
	version: str(),
	command: str(),
	checkedAt: EpochMs,
});

const Found = codexPlugin.document("found", {
	version: 1,
	schema: FoundNow,
	initial: () => ({
		status: { state: "checking" as const, detail: "" },
		models: [],
		at: epochOf(0),
		version: "",
		command: "",
		checkedAt: NO_TIME,
	}),
	persist: true,
	checkpointWhen: () => true,
});

const PromptCacheValue = codexPlugin.thingValue(CodexModels, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

const Cli = codexPlugin.local("cli", {
	version: 1,
	params: {},
	members: {
		status: CliStatus,
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		about: About,
		command: str(),
		definition: method(obj({ model: ModelId }), unknown()),
		check: method(obj({}), nul()),
	},
});

function refused(text: string, message: MessageData): PluginError {
	return new PluginError("refused", text, { message });
}

function toStoredModel(m: DiscoveredCodexModel): Static<typeof Discovered> {
	return {
		id: m.id,
		name: m.name,
		description: m.description,
		configValue: m.configValue,
		contextWindow: String(m.contextWindow),
		efforts: [...m.efforts],
		defaultEffort: m.defaultEffort ?? "",
	};
}

function fromStoredModel(m: Static<typeof Discovered>): DiscoveredCodexModel {
	return {
		id: m.id,
		name: m.name,
		description: m.description,
		configValue: m.configValue,
		contextWindow: Number(m.contextWindow) || 200_000,
		efforts: m.efforts as DiscoveredCodexModel["efforts"],
		defaultEffort: m.defaultEffort ? (m.defaultEffort as DiscoveredCodexModel["defaultEffort"]) : undefined,
	};
}

function serveCli(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Cli, (_params, self) => {
		const found = self.document(Found);
		const schedule = new CheckSchedule();
		let checking: Promise<void> | undefined;
		let recheckNeeded = false;

		const runCheck = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			if (checking) {
				recheckNeeded = true;
				return checking;
			}
			const work = (async () => {
				do {
					recheckNeeded = false;
					try {
						const discovery = await discoverCodex(process.env);
						const now = epochNow();
						await self.tx(async (tx) => {
							const draft = await tx.draft(found);
							draft.status = discovery.status;
							draft.version = discovery.version;
							draft.command = discovery.command;
							draft.checkedAt = now;
							if (discovery.status.state === "ready" && discovery.models.length > 0) {
								draft.models = discovery.models.map(toStoredModel);
								draft.at = now;
							}
						}, ctx);
						schedule.dueIn(discovery.status.state === "ready" ? CHECK_MS : RETRY_MS);
					} catch (error) {
						reportError("codex: check failed", error, ctx);
						schedule.dueIn(RETRY_MS);
					}
				} while (recheckNeeded);
			})();
			checking = work.finally(() => {
				checking = undefined;
			});
			return checking;
		};

		const rows = modelRows(
			self,
			self.derive([found], ([state]): ModelInfo[] =>
				state.models.map((raw) => modelInfo(modelFromDiscovery(fromStoredModel(raw)))),
			),
		);

		self.onLive((ctx) => {
			schedule.dueIn(0);
			return schedule.run(() => runCheck(ctx), ctx);
		});

		return {
			status: self.derive([found], ([state]) => state.status),
			rows,
			refreshedAt: self.derive([found], ([state]): ModelsRefreshedAt =>
				state.at === 0 ? { kind: "never" } : { kind: "refreshed", at: state.at },
			),
			about: self.derive([found], ([state]) => ({ version: state.version, checkedAt: state.checkedAt })),
			command: self.derive([found], ([state]) => state.command),
			definition: async ({ model }) => {
				const match = found.value.models.find((m) => m.id === model);
				if (!match) return null;
				const discovered = fromStoredModel(match);
				return modelDefinition(withRow(modelFromDiscovery(discovered), discovered)) as unknown as JsonValue;
			},
			check: async (_args, ctx) => {
				await runCheck(ctx);
				return null;
			},
		};
	});
}

export default defineFacet((host, self) => {
	serveCli(host);
	thingServer(host, CodexModels, {
		policy: { restrict: {} },
		values: [PromptCacheValue],
		implement: ({ thing, self }) => {
			const cli = self.get(Cli, {});
			const promptCache = PromptCacheValue.at(self, thing);
			return {
				cli: self.derive([cli.status], ([status]) => status),
				about: self.derive([cli.about], ([about]) => about),
				command: () => self.derive([cli.command], ([command]) => command),
				info: self.derive(
					[cli.status],
					([{ state }]): ModelProviderInfo => ({
						providerType: "codex" as ProviderTypeId,
						providerName: "Codex",
						method: "oauth",
						status: state === "missing" || state === "loggedOut" ? "signInAgain" : "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: self.list("models", cli.rows).value,
				modelsRefreshedAt: self.derive([cli.refreshedAt], ([at]) => at),
				authorize: async () => {
					const { state, detail } = cli.status.value;
					if (state === "missing")
						throw refused("Codex: the Codex ACP adapter was not found.", messages.message("missing"));
					if (state === "loggedOut") {
						throw refused("Codex: run `codex auth login` in a terminal to sign in.", messages.message("loggedOut"));
					}
					if (state === "checking") {
						throw refused("Codex: still checking the adapter.", messages.message("checking"));
					}
					if (state !== "ready") {
						throw refused(`Codex: ${detail || "not ready"}`, messages.message("unknown", detail));
					}
					return { auth: { apiKey: "codex" }, source: "Codex Code" };
				},
				signInAgain: async () => {
					throw invalid("args", "codex: no in-app sign-in", { message: messages.message("noSignIn") });
				},
				refreshModels: (_args, ctx) => cli.check({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: CodexModels.name,
			definition: async (_thing, model, ctx) => {
				const answer = await (await ctx.get(Cli, {})).definition({ model }, ctx);
				return (answer ?? undefined) as JsonValue | undefined;
			},
		},
	]);
});
