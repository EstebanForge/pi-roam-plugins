import {
	arr,
	type Ctx,
	constant,
	defineFacet,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	invalid,
	type JsonValue,
	type MessageData,
	map,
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
import { ShellVariableFollowers } from "@earendil-works/pi-roam/v1/server/shell-env";
import { discoverAgyModels, getAgyStatus } from "./acp/cli.ts";
import { type DiscoveredAgyModel, modelFromDiscovery } from "./acp/models.ts";
import { About, AntigravityModels, CliStatus } from "./contract.ts";
import { messages } from "./messages.ts";
import { withRow } from "./own.ts";
import { antigravityPlugin } from "./plugin.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

const VARIABLES = ["PATH", "AGY_BIN"] as const;

const Discovered = obj({
	id: str(),
	name: str(),
	efforts: arr(str()),
	defaultEffort: str(),
	family: str(),
});

const FoundNow = obj({
	status: CliStatus,
	models: arr(Discovered),
	at: EpochMs,
	version: str(),
	command: str(),
	checkedAt: EpochMs,
	env: map(str()),
});

const Found = antigravityPlugin.document("found", {
	version: 1,
	schema: FoundNow,
	initial: () => ({
		status: { state: "checking" as const, detail: "" },
		models: [],
		at: epochOf(0),
		version: "",
		command: "",
		checkedAt: NO_TIME,
		env: {},
	}),
	persist: true,
	checkpointWhen: () => true,
});

const PromptCacheValue = antigravityPlugin.thingValue(AntigravityModels, "prompt-cache", {
	version: 1,
	schema: PromptCache,
	empty: DEFAULT_PROMPT_CACHE,
});

const Cli = antigravityPlugin.local("cli", {
	version: 1,
	params: {},
	members: {
		status: CliStatus,
		rows: ModelRows,
		refreshedAt: ModelsRefreshedAt,
		env: map(str()),
		about: About,
		command: str(),
		definition: method(obj({ model: ModelId }), unknown()),
		check: method(obj({}), nul()),
	},
});

function refused(text: string, message: MessageData): PluginError {
	return new PluginError("refused", text, { message });
}

function toStoredModel(m: DiscoveredAgyModel): Static<typeof Discovered> {
	return {
		id: m.id,
		name: m.name,
		efforts: [...m.efforts],
		defaultEffort: m.defaultEffort ?? "",
		family: m.family,
	};
}

function fromStoredModel(m: Static<typeof Discovered>): DiscoveredAgyModel {
	return {
		id: m.id,
		name: m.name,
		efforts: m.efforts as DiscoveredAgyModel["efforts"],
		defaultEffort: m.defaultEffort ? (m.defaultEffort as DiscoveredAgyModel["defaultEffort"]) : undefined,
		family: m.family,
	};
}

function serveCli(host: FacetHost): void {
	host.serve(Cli, (_params, self) => {
		const found = self.document(Found);
		const schedule = new CheckSchedule();
		// Read lazily: the document is not readable at activation; the first check or a shell variable starts it.
		let env: Record<string, string> | undefined;
		let checking: Promise<void> | undefined;
		let recheckNeeded = false;

		const runCheck = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
			env ??= { ...found.value.env };
			if (checking) {
				recheckNeeded = true;
				return checking;
			}
			const work = (async () => {
				do {
					recheckNeeded = false;
					try {
						const snapshotEnv = { ...env };
						const statusRun = await getAgyStatus(snapshotEnv);
						const now = epochNow();
						if (statusRun.state !== "ready") {
							await self.tx(async (tx) => {
								const draft = await tx.draft(found);
								draft.status = { state: statusRun.state, detail: statusRun.detail };
								draft.version = statusRun.version;
								draft.command = statusRun.command;
								draft.checkedAt = now;
								draft.env = snapshotEnv;
							}, ctx);
							schedule.dueIn(RETRY_MS);
							continue;
						}
						const discovery = await discoverAgyModels(statusRun.command, snapshotEnv);
						await self.tx(async (tx) => {
							const draft = await tx.draft(found);
							draft.status = { state: discovery.state, detail: discovery.detail };
							draft.version = statusRun.version;
							draft.command = statusRun.command;
							draft.checkedAt = now;
							draft.env = snapshotEnv;
							if (discovery.state === "ready" && discovery.models.length > 0) {
								draft.models = discovery.models.map(toStoredModel);
								draft.at = now;
							}
						}, ctx);
						schedule.dueIn(discovery.state === "ready" ? CHECK_MS : RETRY_MS);
					} catch (error) {
						reportError("antigravity: check failed", error, ctx);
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

		self.contribute(ShellVariableFollowers, [
			{
				follower: antigravityPlugin.id("variables"),
				names: constant(VARIABLES),
				changed: async (name, value, ctx) => {
					env ??= { ...found.value.env };
					if (value === undefined) delete env[name];
					else env[name] = value;
					await runCheck(ctx);
				},
				notFollowed: async (_names, ctx) => {
					await runCheck(ctx);
				},
			},
		]);

		self.onLive((ctx) => {
			schedule.dueIn(0);
			return schedule.run(() => runCheck(ctx), ctx);
		});

		return {
			status: self.derive([found], ([state]) => state.status),
			rows,
			refreshedAt: self.derive([found], ([state]) =>
				state.at === 0 ? ({ kind: "never" } as const) : ({ kind: "refreshed", at: state.at } as const),
			),
			env: self.derive([found], ([state]) => state.env),
			about: self.derive([found], ([state]) => ({ version: state.version, checkedAt: state.checkedAt })),
			command: self.derive([found], ([state]) => state.command),
			definition: async ({ model }) => {
				const match = found.value.models.find((m) => m.id === model);
				if (!match) return null;
				const discovered = fromStoredModel(match);
				const def = modelDefinition(withRow(modelFromDiscovery(discovered), discovered));
				return { value: JSON.stringify(def) };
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
	thingServer(host, AntigravityModels, {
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
						providerType: "antigravity" as ProviderTypeId,
						providerName: "Antigravity",
						method: "oauth",
						status: state === "missing" || state === "loggedOut" ? "signInAgain" : "signedIn",
						catalog: { kind: "listed" },
					}),
				),
				models: self.list("models", cli.rows).value,
				modelsRefreshedAt: self.derive([cli.refreshedAt], ([at]) => at),
				authorize: async () => {
					const { state, detail } = cli.status.value;
					if (state === "missing") throw refused("Antigravity: agy was not found on PATH.", messages.message("missing"));
					if (state === "loggedOut") {
						throw refused("Antigravity: run `agy` in a terminal to sign in.", messages.message("loggedOut"));
					}
					if (state === "checking") {
						throw refused("Antigravity: still checking the agy command.", messages.message("checking"));
					}
					if (state !== "ready") {
						throw refused(`Antigravity: ${detail || "not ready"}`, messages.message("unknown", detail));
					}
					return { auth: { apiKey: "antigravity" }, env: cli.env.value, source: "Antigravity" };
				},
				signInAgain: async () => {
					throw invalid("args", "antigravity: no in-app sign-in", { message: messages.message("noSignIn") });
				},
				refreshModels: (_args, ctx) => cli.check({}, ctx),
				promptCache: promptCache.value,
				setPromptCache: (change, ctx) => setPromptCache(promptCache, change, ctx),
			};
		},
	});
	self.contribute(ModelDefinitions, [
		{
			kind: AntigravityModels.name,
			definition: async (_thing, model, ctx) => {
				const answer = await (await ctx.get(Cli, {})).definition({ model }, ctx);
				return answer ? (JSON.parse(answer.value) as JsonValue) : undefined;
			},
		},
	]);
});
