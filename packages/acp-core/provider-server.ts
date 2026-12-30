// The shared model-provider facet for the ACP provider plugins (server side only): the provider kind, its Cli service
// (discovery schedule, persisted model catalog, prompt cache), its authorize/sign-in answers and the ModelDefinitions
// contribution. A provider plugin supplies only its adapter, discovery, model catalog mapping and wording.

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
	map,
	type MessageData,
	method,
	type Model,
	NO_TIME,
	nul,
	obj,
	type Api,
	type PiRoamPrincipal,
	type Plugin,
	PluginError,
	reportError,
	type Schema,
	type StoreSelf,
	str,
	type ThingKind,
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
import { withDiscoveredRow } from "./provider-row.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

/** What one discovery of a provider found: its CLI status, catalog, version and command, plus the environment it used. */
export interface AcpProviderDiscovery<M> {
	readonly status: { readonly state: "ready" | "missing" | "loggedOut" | "unknown"; readonly detail: string };
	readonly models: readonly M[];
	readonly version: string;
	readonly command: string;
	readonly env?: Record<string, string>;
}

/** The shared provider facet's options: everything that differs between the ACP provider plugins. */
export interface AcpProviderFacetOptions<
	M,
	Stored extends { readonly id: string },
	P extends string,
	CliStatusSchema extends Schema,
	AboutSchema extends Schema,
	DiscoveredSchema extends Schema,
> {
	/** The plugin's own name maker (its documents, local contracts and thing values live on it). */
	readonly plugin: Plugin<P>;
	/** The model provider kind (implements `ModelProvider`). */
	readonly modelsKind: ThingKind;
	/** The provider's contract schemas for the CLI status, the about state and one stored model row. */
	readonly schemas: {
		readonly cliStatus: CliStatusSchema;
		readonly about: AboutSchema;
		readonly discovered: DiscoveredSchema;
	};
	/** The pi-ai provider type id and display name. */
	readonly providerType: string;
	readonly providerName: string;
	/** The authorize answer's source label ("Claude Code", "Codex", "Antigravity"). */
	readonly source: string;
	/** The authorize refusal's provider-specific sentences. */
	readonly missingText: string;
	readonly loginText: string;
	readonly checkingText: string;
	/** The plugin's message catalog entries the shared answers use. */
	readonly messages: {
		readonly missing: MessageData;
		readonly loggedOut: MessageData;
		readonly checking: MessageData;
		readonly unknown: (detail: string) => MessageData;
		readonly noSignIn: MessageData;
	};
	/** Store and expose the shell environment discovery uses (agy's PATH and AGY_BIN). */
	readonly env?: boolean;
	/** One check of the provider's CLI: its status, models and version. `env` is the stored shell environment. */
	readonly discover: (env: Record<string, string>) => Promise<AcpProviderDiscovery<M>>;
	readonly toStored: (model: M) => Stored;
	readonly fromStored: (model: Stored) => M;
	readonly modelFromDiscovery: (model: M) => Model<Api>;
	/** Extra setup inside the Cli service: antigravity follows its shell variables and rechecks. */
	readonly setup?: (args: {
		readonly self: StoreSelf<PiRoamPrincipal>;
		/** The stored shell environment, read lazily (the document is not readable at activation). */
		readonly env: () => Record<string, string>;
		readonly runCheck: (ctx: Ctx<PiRoamPrincipal>) => Promise<void>;
	}) => void;
}

function refused(text: string, message: MessageData): PluginError {
	return new PluginError("refused", text, { message });
}

/** The ACP provider plugin's server facet: the shared provider wiring around the plugin's adapter and discovery. */
export function defineAcpProviderFacet<
	M,
	Stored extends { readonly id: string },
	P extends string,
	CliStatusSchema extends Schema,
	AboutSchema extends Schema,
	DiscoveredSchema extends Schema,
>(options: AcpProviderFacetOptions<M, Stored, P, CliStatusSchema, AboutSchema, DiscoveredSchema>) {
	const { plugin, modelsKind, schemas, messages } = options;

	const FoundNow = obj({
		status: schemas.cliStatus,
		models: arr(schemas.discovered),
		at: EpochMs,
		version: str(),
		command: str(),
		checkedAt: EpochMs,
		...(options.env ? { env: map(str()) } : {}),
	});

	// The chord document/local/kind generics cannot be expressed through a shared helper without leaking the plugin's
	// contract types; the runtime shapes are the plugin's own schemas, checked by the host when it registers them.
	// biome-ignore lint/suspicious/noExplicitAny: the document's value type is the plugin's schema.
	const Found: any = plugin.document("found", {
		version: 1,
		schema: FoundNow as never,
		initial: () =>
			({
				status: { state: "checking", detail: "" },
				models: [],
				at: epochOf(0),
				version: "",
				command: "",
				checkedAt: NO_TIME,
				...(options.env ? { env: {} } : {}),
			}) as never,
		persist: true,
		checkpointWhen: () => true,
	});

	const PromptCacheValue = plugin.thingValue(modelsKind, "prompt-cache", {
		version: 1,
		schema: PromptCache,
		empty: DEFAULT_PROMPT_CACHE,
	});

	const Cli = plugin.local("cli", {
		version: 1,
		params: {},
		members: {
			status: schemas.cliStatus,
			rows: ModelRows,
			refreshedAt: ModelsRefreshedAt,
			...(options.env ? { env: map(str()) } : {}),
			about: schemas.about,
			command: str(),
			definition: method(obj({ model: ModelId }), unknown()),
			check: method(obj({}), nul()),
		},
	});

	return defineFacet((host: FacetHost<PiRoamPrincipal>, self) => {
		// biome-ignore lint/suspicious/noExplicitAny: the Cli service's self is the host's typed store self for the plugin contract.
		host.serve(Cli as never, ((_params: unknown, cliSelf: any) => {
			const found = cliSelf.document(Found);
			const schedule = new CheckSchedule();
			// Read lazily: the document is not readable at activation; the first check or a shell variable starts it.
			let storedEnv: Record<string, string> | undefined;
			const env = (): Record<string, string> => {
				storedEnv ??= options.env ? { ...(found.value.env as Record<string, string>) } : {};
				return storedEnv;
			};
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
							const snapshotEnv = { ...env() };
							const discovery = await options.discover(snapshotEnv);
							if (options.env && discovery.env !== undefined) storedEnv = { ...discovery.env };
							const now = epochNow();
							await cliSelf.tx(async (tx: any) => {
								const draft = await tx.draft(found);
								draft.status = discovery.status;
								draft.version = discovery.version;
								draft.command = discovery.command;
								draft.checkedAt = now;
								if (options.env) draft.env = discovery.env ?? snapshotEnv;
								if (discovery.status.state === "ready" && discovery.models.length > 0) {
									draft.models = discovery.models.map((model) => options.toStored(model));
									draft.at = now;
								}
							}, ctx);
							schedule.dueIn(discovery.status.state === "ready" ? CHECK_MS : RETRY_MS);
						} catch (error) {
							reportError(`${options.providerType}: check failed`, error, ctx);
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
				cliSelf,
				cliSelf.derive([found], ([state]: [{ models: Stored[] }]): ModelInfo[] =>
					state.models.map((raw) => modelInfo(options.modelFromDiscovery(options.fromStored(raw)))),
				),
			);

			options.setup?.({ self: cliSelf as StoreSelf<PiRoamPrincipal>, env, runCheck });

			cliSelf.onLive((ctx: Ctx<PiRoamPrincipal>) => {
				schedule.dueIn(0);
				return schedule.run(() => runCheck(ctx), ctx);
			});

			return {
				status: cliSelf.derive([found], ([state]: [{ status: unknown }]) => state.status),
				rows,
				refreshedAt: cliSelf.derive([found], ([state]: [{ at: number }]): ModelsRefreshedAt =>
					state.at === 0 ? { kind: "never" } : { kind: "refreshed", at: state.at as never },
				),
				...(options.env
					? { env: cliSelf.derive([found], ([state]: [{ env: Record<string, string> }]) => state.env) }
					: {}),
				about: cliSelf.derive([found], ([state]: [{ version: string; checkedAt: number }]) => ({
					version: state.version,
					checkedAt: state.checkedAt,
				})),
				command: cliSelf.derive([found], ([state]: [{ command: string }]) => state.command),
				definition: async ({ model }: { model: string }) => {
					const match = (found.value.models as Stored[]).find((m) => m.id === model);
					if (!match) return null;
					const discovered = options.fromStored(match);
					return modelDefinition(withDiscoveredRow(options.modelFromDiscovery(discovered), discovered)) as unknown as JsonValue;
				},
				check: async (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
					await runCheck(ctx);
					return null;
				},
			};
		}) as never);

		// biome-ignore lint/suspicious/noExplicitAny: the kind's contract is the plugin's own; the shared facet fills its ModelProvider members.
		thingServer(host, modelsKind as any, {
			policy: { restrict: {} },
			values: [PromptCacheValue],
			implement: ({ thing, self: thingSelf }: { thing: never; self: any }) => {
				const cli = thingSelf.get(Cli, {});
				const promptCache = PromptCacheValue.at(thingSelf, thing);
				return {
					cli: thingSelf.derive([cli.status], ([status]: [unknown]) => status),
					about: thingSelf.derive([cli.about], ([about]: [unknown]) => about),
					command: () => thingSelf.derive([cli.command], ([command]: [string]) => command),
					info: thingSelf.derive(
						[cli.status],
						([{ state }]: [{ state: string }]): ModelProviderInfo => ({
							providerType: options.providerType as ProviderTypeId,
							providerName: options.providerName,
							method: "oauth",
							status: state === "missing" || state === "loggedOut" ? "signInAgain" : "signedIn",
							catalog: { kind: "listed" },
						}),
					),
					models: thingSelf.list("models", cli.rows).value,
					modelsRefreshedAt: thingSelf.derive([cli.refreshedAt], ([at]: [unknown]) => at),
					authorize: async () => {
						const { state, detail } = cli.status.value as { state: string; detail: string };
						if (state === "missing") throw refused(`${options.providerName}: ${options.missingText}`, messages.missing);
						if (state === "loggedOut") throw refused(`${options.providerName}: ${options.loginText}`, messages.loggedOut);
						if (state === "checking") throw refused(`${options.providerName}: ${options.checkingText}`, messages.checking);
						if (state !== "ready") {
							throw refused(`${options.providerName}: ${detail || "not ready"}`, messages.unknown(detail));
						}
						return {
							auth: { apiKey: options.providerType },
							...(options.env ? { env: (cli as { env?: { value: Record<string, string> } }).env?.value } : {}),
							source: options.source,
						};
					},
					signInAgain: async () => {
						throw invalid("args", `${options.providerType}: no in-app sign-in`, { message: messages.noSignIn });
					},
					refreshModels: (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => cli.check({}, ctx),
					promptCache: promptCache.value,
					setPromptCache: (change: unknown, ctx: Ctx<PiRoamPrincipal>) => setPromptCache(promptCache, change as never, ctx),
				};
			},
		} as never);

		self.contribute(ModelDefinitions, [
			{
				kind: modelsKind.name,
				definition: async (_thing: unknown, model: string, ctx: Ctx<PiRoamPrincipal>) => {
					const cli = (await ctx.get(Cli as never, {})) as unknown as {
						definition: (args: { model: string }, ctx: Ctx<PiRoamPrincipal>) => Promise<JsonValue | null>;
					};
					const answer = await cli.definition({ model }, ctx);
					return (answer ?? undefined) as JsonValue | undefined;
				},
			},
		] as never);
	});
}

