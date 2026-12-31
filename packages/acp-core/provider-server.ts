// The shared model-provider facet for the ACP provider plugins (server side only): the provider kind, its Cli service
// (discovery schedule, persisted model catalog, prompt cache), its authorize/sign-in answers and the ModelDefinitions
// contribution. A provider plugin supplies only its adapter, discovery, model catalog mapping and wording.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
	type Api,
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	EpochMs,
	epochNow,
	epochOf,
	type FacetHost,
	forbidden,
	invalid,
	type JsonValue,
	type MessageData,
	type Model,
	map,
	method,
	NO_TIME,
	nul,
	obj,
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
import { loadProvider, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	CheckSchedule,
	ModelDefinitions,
	ModelRows,
	modelDefinition,
	modelInfo,
	modelRows,
	setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { ownersAlone } from "./owner.ts";
import { withDiscoveredRow } from "./provider-row.ts";

const CHECK_MS = 4 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const CATALOG_MS = 4 * 60 * 60 * 1000;
const CATALOG_PATIENCE_MS = 10_000;

/** One model of pi.dev's list: its id, name and prices (dollars per million tokens). */
export type ListedModel = {
	readonly id: string;
	readonly name?: string;
	readonly cost?: {
		readonly input?: number;
		readonly output?: number;
		readonly cacheRead?: number;
		readonly cacheWrite?: number;
	};
};

/** The list prices of a provider's models on pi.dev, matched to what its CLI offers. */
export interface AcpCatalogOptions {
	/** The provider id on pi.dev's model list: "anthropic", "openai", "google". */
	readonly provider: string;
	/** How a discovered model finds its entry; by default its id, then its name ("Opus 5.6" is "claude-opus-5-6"). */
	readonly match?: (model: Model<Api>, listed: readonly ListedModel[]) => ListedModel | undefined;
}

const normName = (text: string) =>
	text
		.toLowerCase()
		.replace(/^claude\s+/, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");

/** The pi.dev entry for `model`: the same id, else the same name ("Claude Opus 5.6" for "Opus 5.6"). */
export function matchListed(model: Model<Api>, listed: readonly ListedModel[]): ListedModel | undefined {
	const exact = listed.find((one) => one.id === model.id);
	if (exact !== undefined) return exact;
	const name = normName(model.name);
	if (name === "") return undefined;
	return (
		listed.find((one) => one.name !== undefined && normName(one.name) === name) ??
		listed.find((one) => normName(one.id) === name)
	);
}

const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0);

/** `model` with the prices of its entry in `listed`; unchanged when the list has none for it. */
export function withListedCost(
	model: Model<Api>,
	listed: readonly ListedModel[],
	match: (model: Model<Api>, listed: readonly ListedModel[]) => ListedModel | undefined = matchListed,
): Model<Api> {
	const found = match(model, listed);
	if (found?.cost === undefined) return model;
	return {
		...model,
		cost: {
			input: num(found.cost.input),
			output: num(found.cost.output),
			cacheRead: num(found.cost.cacheRead),
			cacheWrite: num(found.cost.cacheWrite),
		},
	};
}

/** The models of `provider`'s list, as read from pi.dev's answer or the cache file. */
function listedOf(raw: unknown): ListedModel[] {
	if (!Array.isArray(raw)) return [];
	const out: ListedModel[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const one = entry as Record<string, unknown>;
		if (typeof one.id !== "string" || one.id === "") continue;
		const cost =
			typeof one.cost === "object" && one.cost !== null ? (one.cost as Record<string, unknown>) : undefined;
		out.push({
			id: one.id,
			...(typeof one.name === "string" ? { name: one.name } : {}),
			...(cost === undefined
				? {}
				: {
						cost: {
							input: num(cost.input),
							output: num(cost.output),
							cacheRead: num(cost.cacheRead),
							cacheWrite: num(cost.cacheWrite),
						},
					}),
		});
	}
	return out;
}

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
	/** UTF-8 byte cap for the flattened text-only prompt (the adapter's `promptBudgetBytes`), exposed on each model. */
	readonly promptBudgetBytes?: number;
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
		/** Told to a session's worker when someone other than an owner can write there. */
		readonly othersHere: MessageData;
	};
	/** The provider's models on pi.dev's list: prices for the discovered models. Absent: cost stays as discovery gives it. */
	readonly catalog?: AcpCatalogOptions;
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
		host.serve(
			Cli as never,
			// biome-ignore lint/suspicious/noExplicitAny: the Cli service's self is the host's typed store self for the plugin contract.
			((_params: unknown, cliSelf: any) => {
				const found = cliSelf.document(Found);
				const schedule = new CheckSchedule();
				const runtime = cliSelf.registry(ServerRuntime);
				/** The list prices of the provider's models, when `catalog` is given. */
				const listed: { readonly value: readonly ListedModel[]; set(value: readonly ListedModel[]): void } =
					cliSelf.writable([]);
				let catalogAt = 0;
				let cataloging: Promise<void> | undefined;
				let shipped: ListedModel[] | undefined;
				const catalogFile = (): string | undefined => {
					const catalog = options.catalog;
					if (catalog === undefined) return undefined;
					return join(runtime.value.cacheDir, options.plugin.name, `catalog-${catalog.provider}.json`);
				};
				const shippedModels = async (provider: string): Promise<ListedModel[]> => {
					if (shipped !== undefined) return shipped;
					try {
						shipped = listedOf((await loadProvider(provider))?.getModels() ?? []);
					} catch {
						shipped = [];
					}
					return shipped;
				};
				const applyCatalog = (base: readonly ListedModel[], fetched: readonly ListedModel[]): void => {
					const byId = new Map<string, ListedModel>();
					for (const one of base) byId.set(one.id, one);
					for (const one of fetched) byId.set(one.id, one);
					listed.set([...byId.values()]);
				};
				const refreshCatalog = (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
					const catalog = options.catalog;
					if (catalog === undefined) return Promise.resolve();
					cataloging ??= (async () => {
						const origin = runtime.value.modelCatalogOrigin;
						if (origin === null) return;
						const url = new URL(`/api/models/providers/${encodeURIComponent(catalog.provider)}`, origin);
						url.searchParams.set("types", "chat");
						const response = await fetch(url, {
							headers: { accept: "application/json" },
							signal: AbortSignal.timeout(CATALOG_PATIENCE_MS),
						});
						if (!response.ok) throw new Error(`pi.dev answered ${response.status}`);
						const models = listedOf(await response.json());
						if (models.length === 0) throw new Error("pi.dev's answer has no model in it");
						catalogAt = Date.now();
						applyCatalog(await shippedModels(catalog.provider), models);
						const file = catalogFile();
						if (file !== undefined) {
							const part = `${file}.part`;
							await mkdir(dirname(part), { recursive: true });
							await writeFile(part, JSON.stringify({ at: catalogAt, models }));
							await rename(part, file);
						}
					})()
						.catch((error: unknown) => {
							reportError(`${options.providerType}: the model list`, error, ctx);
						})
						.finally(() => {
							cataloging = undefined;
						});
					return cataloging;
				};
				const maybeCatalog = async (ctx: Ctx<PiRoamPrincipal>): Promise<void> => {
					const catalog = options.catalog;
					if (catalog === undefined) return;
					const file = catalogFile();
					if (catalogAt === 0 && file !== undefined) {
						try {
							const cached = JSON.parse(await readFile(file, "utf8")) as { at?: unknown; models?: unknown };
							catalogAt = typeof cached.at === "number" ? cached.at : 0;
							applyCatalog(await shippedModels(catalog.provider), listedOf(cached.models));
						} catch {
							applyCatalog(await shippedModels(catalog.provider), []);
						}
					}
					if (Date.now() - catalogAt < CATALOG_MS) return;
					await refreshCatalog(ctx);
				};
				const priced = (discovered: M): Model<Api> => {
					const base = options.modelFromDiscovery(discovered);
					if (options.catalog === undefined) return base;
					return withListedCost(base, listed.value, options.catalog.match);
				};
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
								void maybeCatalog(ctx).catch(() => {});
								const snapshotEnv = { ...env() };
								const discovery = await options.discover(snapshotEnv);
								if (options.env && discovery.env !== undefined) storedEnv = { ...discovery.env };
								const now = epochNow();
								// biome-ignore lint/suspicious/noExplicitAny: the transaction's draft types are the plugin's own schema.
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
					cliSelf.derive([found, listed], ([state]: [{ models: Stored[] }]): ModelInfo[] =>
						state.models.map((raw) => modelInfo(priced(options.fromStored(raw)))),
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
					refreshedAt: cliSelf.derive(
						[found],
						([state]: [{ at: number }]): ModelsRefreshedAt =>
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
						return modelDefinition(
							withDiscoveredRow(priced(discovered), discovered, options.promptBudgetBytes),
						) as unknown as JsonValue;
					},
					check: async (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
						await runCheck(ctx);
						return null;
					},
				};
			}) as never,
		);

		thingServer(
			host,
			// biome-ignore lint/suspicious/noExplicitAny: the kind's contract is the plugin's own; the shared facet fills its ModelProvider members.
			modelsKind as any,
			{
				policy: { restrict: {} },
				values: [PromptCacheValue],
				// biome-ignore lint/suspicious/noExplicitAny: the thing's self carries the plugin's own kind contract.
				implement: ({ thing, self: thingSelf }: { thing: never; self: any }) => {
					const cli = thingSelf.get(Cli, {});
					const runtime = thingSelf.registry(ServerRuntime);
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
						authorize: async (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => {
							const { state, detail } = cli.status.value as { state: string; detail: string };
							if (state === "missing")
								throw refused(`${options.providerName}: ${options.missingText}`, messages.missing);
							if (state === "loggedOut")
								throw refused(`${options.providerName}: ${options.loginText}`, messages.loggedOut);
							if (state === "checking")
								throw refused(`${options.providerName}: ${options.checkingText}`, messages.checking);
							if (state !== "ready") {
								throw refused(`${options.providerName}: ${detail || "not ready"}`, messages.unknown(detail));
							}
							// A personal sign-in answers only where nobody but an owner of this Pi can write: what someone else
							// asked there would be asked with the owner's plan.
							const asker = ctx.principal as PiRoamPrincipal | undefined;
							if (asker?.kind === "worker") {
								const alone = await runtime.value.host.root(
									(server: Ctx<PiRoamPrincipal>) => ownersAlone(asker.session, server),
									BACKGROUND_CONTEXT,
								);
								if (!alone)
									throw forbidden(`${options.providerType}: others write in this session`, {
										message: messages.othersHere,
									});
							}
							return {
								auth: { apiKey: options.providerType },
								...(options.env
									? { env: (cli as { env?: { value: Record<string, string> } }).env?.value }
									: {}),
								source: options.source,
							};
						},
						signInAgain: async () => {
							throw invalid("args", `${options.providerType}: no in-app sign-in`, {
								message: messages.noSignIn,
							});
						},
						refreshModels: (_args: unknown, ctx: Ctx<PiRoamPrincipal>) => cli.check({}, ctx),
						promptCache: promptCache.value,
						setPromptCache: (change: unknown, ctx: Ctx<PiRoamPrincipal>) =>
							setPromptCache(promptCache, change as never, ctx),
					};
				},
			} as never,
		);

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
