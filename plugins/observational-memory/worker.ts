// The observational memory plugin on a session's worker: a part of the `Observational memory` settings thing, plus the
// `ObservationalMemory` worker remote behind the session Status pane. Consolidation runs asynchronously in a
// single-flight background task from `onRunEnd` (never blocking the conversation); compaction filters to renderable
// source entries and runs a bounded catch-up observer before summarizing from the ledger; `recall_observations`
// resolves memory ids back to their original pre-compaction source entries.

import {
	BACKGROUND_CONTEXT,
	type Context,
	contribute,
	defineFacet,
	described,
	type EpochMs,
	type FacetHost,
	invalid,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	str,
	unknown,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	type CompactionHooks,
	CompactionTask,
	type Conversation,
	type ConversationId,
	type EntryId,
	type EntryRecord,
	GenerationTask,
	type Harness,
	hook,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	type OpenHarness,
	SessionHarness,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULTS, type ObservationalSettings, parseModel } from "./config.ts";
import {
	ConsolidateTask,
	catchUpObserver,
	hasPendingConsolidationWork,
	latestResetEntryId,
	type MemoryInput,
	needsConsolidation,
	newestRenderableSourceId,
	pendingSourceTokens,
	scheduleBackgroundConsolidation,
	serializeEntry,
} from "./consolidate.ts";
import { type MemoryStatus, ObservationalMemory, ObservationalSettingsKind } from "./contract.ts";
import {
	activeObservations,
	allLedgerErrors,
	emptyLedger,
	epochActiveObservations,
	isMemoryId,
	latestLedgerError,
	observationLine,
	observationPoolTokens,
	readLedger,
	recall,
	reflectionLine,
	reflectionPoolTokens,
	renderSummary,
	resolveRecallById,
} from "./ledger.ts";
import { observationalPlugin } from "./plugin.ts";

/** The recall tool's output cap. */
const RECALL_MAX_CHARS = 30_000;

/** Cap per serialized raw source entry in `recall_observations` so one large entry cannot starve others. */
const RECALL_MAX_ENTRY_CHARS = 6_000;

/** Maximum distinct raw source entries fetched for a single id recall. */
const RECALL_MAX_SOURCE_ENTRIES = 40;

/** Maximum ledger observations/reflections transferred in one Status RPC payload. */
const STATUS_MAX_ENTRIES = 500;

/** Overview tab recent preview sizes when `includeEntries` is false. */
const OVERVIEW_RECENT_REFLECTIONS = 3;
const OVERVIEW_RECENT_OBSERVATIONS = 5;

/** Hard cap for status pending-token scan so huge passive backlogs do not scan unbounded history per refresh. */
const STATUS_PENDING_SCAN_FLOOR = 500_000;

/** Durable's task graph, followed once per worker while any Status pane is open. */
const FollowedTasks = observationalPlugin.local("followed-tasks", {
	version: 1,
	params: {},
	members: { graph: unknown() },
});

/** Whether `conversationId` is owned by a task (a subagent conversation) rather than a top-level/forked conversation. */
export async function isSubagentConversation(
	durable: Harness,
	id: ConversationId,
	context: Context,
): Promise<boolean> {
	const record = await durable.commit((tx) => tx.conversation(id), context);
	return record?.owner !== undefined;
}

function toMemoryInput(settings: ObservationalSettings, force = false): MemoryInput {
	const model = parseModel(settings.model);
	return {
		observeAfterTokens: settings.observeAfterTokens,
		reflectAfterTokens: settings.reflectAfterTokens,
		observationsPoolMaxTokens: settings.observationsPoolMaxTokens,
		observationsPoolTargetTokens: settings.observationsPoolTargetTokens,
		agentMaxTokens: settings.agentMaxTokens,
		...(model === undefined ? {} : { model }),
		...(force ? { force: true } : {}),
	};
}

/** The agents' tool: recall stored memories by keyword, or resolve an exact 12-hex id back to its raw source entries. */
export function createRecallTool() {
	return defineTool({
		name: "recall_observations",
		direct: true,
		description:
			"Recalls this session's observational memory. Pass an exact 12-hex observation or reflection id to recover its original pre-compaction source transcript entries; pass keywords to search recorded observations and reflections; omit query to list recorded memories.",
		parameters: obj({
			query: opt(
				described(
					str({ max: 400 }),
					"A 12-hex observation or reflection id (returns original source entries), or keywords to search. Omitted: list memories.",
				),
			),
		}),
		execute: async ({ query }, api, context) => {
			const ledger = await readLedger(api, api.conversationId, context);
			if (ledger === undefined || (ledger.observations.length === 0 && ledger.reflections.length === 0)) {
				return {
					output: [{ type: "text" as const, text: "No observational memory recorded for this conversation yet." }],
				};
			}
			const trimmed = query?.trim() ?? "";

			// Exact 12-hex memory id: resolve supporting observations (for reflections) and return raw source transcript entries.
			if (isMemoryId(trimmed.toLowerCase())) {
				const resolved = resolveRecallById(ledger, trimmed);
				if (resolved.found) {
					const requestedIds = resolved.sourceEntryIds.slice(0, RECALL_MAX_SOURCE_ENTRIES);
					const truncatedIdsCount = resolved.sourceEntryIds.length - requestedIds.length;
					const fetched = await api.commit(async (tx) => {
						const records: EntryRecord[] = [];
						const missing: number[] = [];
						for (const id of requestedIds) {
							const page = await tx.scanEntries(
								{ conversationId: api.conversationId, minEntryId: id as EntryId, maxEntryId: id as EntryId },
								1,
							);
							const found = page.items[0];
							if (found === undefined) missing.push(id);
							else records.push(found);
						}
						return { records, missing };
					}, context);

					const sections: string[] = [];
					if (resolved.reflections.length > 0) {
						sections.push("## Reflections", ...resolved.reflections.map(reflectionLine));
					}
					if (resolved.observations.length > 0) {
						sections.push(
							"## Observations",
							...resolved.observations.map(({ observation, status }) =>
								status === "dropped"
									? `${observationLine(observation)} [dropped]`
									: observationLine(observation),
							),
						);
					}
					if (resolved.missingSupportingObservationIds.length > 0) {
						sections.push(
							`Missing supporting observations: ${resolved.missingSupportingObservationIds.join(", ")}`,
						);
					}
					if (fetched.records.length > 0) {
						const renderedSources = fetched.records
							.map((entry) =>
								serializeEntry(
									{ id: entry.id, kind: entry.kind, model: entry.model, author: inputAuthor(entry) },
									{ maxEntryChars: RECALL_MAX_ENTRY_CHARS },
								),
							)
							.filter((text) => text !== "");
						if (renderedSources.length > 0) {
							sections.push("## Source entries", ...renderedSources);
						}
					}
					const missingAll = [...fetched.missing.map(String), ...resolved.invalidSourceEntryIds];
					if (missingAll.length > 0) {
						sections.push(`Missing source entries: ${missingAll.join(", ")}`);
					}
					if (truncatedIdsCount > 0) {
						sections.push(`(${truncatedIdsCount} additional source entries omitted due to per-call cap)`);
					}
					const text = sections.join("\n\n");
					return {
						output: [
							{
								type: "text" as const,
								text:
									text.length > RECALL_MAX_CHARS ? `${text.slice(0, RECALL_MAX_CHARS)}\n… [truncated]` : text,
							},
						],
					};
				}
			}

			const found = recall(ledger, query);
			const dropped = new Set(ledger.droppedObservationIds);
			const lines: string[] = [];
			// Newest memories first so the 30k output cap never hides recent facts behind old ones.
			if (found.reflections.length > 0) {
				lines.push("## Reflections", ...[...found.reflections].reverse().map(reflectionLine));
			}
			if (found.observations.length > 0) {
				lines.push(
					"## Observations",
					...[...found.observations].reverse().map((observation) => {
						const tag = dropped.has(observation.id) ? " [dropped]" : "";
						return `${observationLine(observation)}${tag}`;
					}),
				);
			}
			if (lines.length === 0) {
				const total = ledger.observations.length;
				lines.push(`No memory matches "${trimmed}". The memory holds ${total} observations.`);
			} else {
				lines.push("", "Pass a 12-hex observation or reflection id to recover its original source entries.");
			}
			const text = lines.join("\n");
			return {
				output: [
					{
						type: "text" as const,
						text: text.length > RECALL_MAX_CHARS ? `${text.slice(0, RECALL_MAX_CHARS)}\n… [truncated]` : text,
					},
				],
			};
		},
	});
}

/**
 * Compaction `beforeCompact` handler: skips subagents and custom `/compact <instructions>` requests, filters to
 * renderable source entries, runs bounded catch-up observer chunks when unobserved source entries sit before the cut
 * (unless passive), and renders the current-epoch observational summary once covered.
 */
export function createBeforeCompactHook(
	getSettings: () => ObservationalSettings,
	getDurable: () => Harness | undefined,
): NonNullable<CompactionHooks["beforeCompact"]> {
	return async (compaction, api, context) => {
		if (compaction.instructions !== undefined && compaction.instructions.trim() !== "") return undefined;
		const durable = getDurable();
		if (durable !== undefined && (await isSubagentConversation(durable, api.conversationId, context))) {
			return undefined;
		}
		const settings = getSettings();
		const newestSource = newestRenderableSourceId(compaction.entries);
		const compactionResetId = latestResetEntryId(compaction.entries);
		let ledger = await readLedger(api, api.conversationId, context);

		if (newestSource > (ledger?.observationCoverage ?? 0)) {
			if (settings.passive) return undefined;
			if (durable === undefined) return undefined;
			const agent = await api.agent(context);
			const catchUp = await catchUpObserver({
				durable,
				reader: api,
				models: api.models,
				agent,
				conversationId: api.conversationId,
				upToEntryId: newestSource,
				input: toMemoryInput(settings),
				now: api.now(),
				signal: context.abortSignal,
				report: (error) => reportError("observational-memory: catch-up observer", error, BACKGROUND_CONTEXT),
				context,
			});
			if (!catchUp.ok) return undefined;
			ledger = await readLedger(api, api.conversationId, context);
		}

		if (ledger === undefined) return undefined;
		if (newestSource > ledger.observationCoverage) return undefined;
		const summary = renderSummary(ledger, settings.observationsPoolMaxTokens, { resetEntryId: compactionResetId });
		return summary === "" ? undefined : { kind: "summary", summary };
	};
}

/** Computes a Status pane snapshot for one conversation (summary-only when `includeEntries` is false). */
export async function buildMemoryStatus(
	durable: Harness,
	conversation: Conversation,
	settings: ObservationalSettings,
	context: Context,
	options?: { includeEntries?: boolean },
): Promise<MemoryStatus> {
	const includeEntries = options?.includeEntries ?? true;
	const [subagent, agent] = await Promise.all([
		isSubagentConversation(durable, conversation.id, context),
		conversation.agent(context),
	]);

	const configuredModel = settings.model.trim();
	const effectiveModel =
		configuredModel !== ""
			? configuredModel
			: agent.model !== undefined
				? `${agent.model.provider}/${agent.model.modelId}`
				: "";

	if (subagent) {
		return {
			passive: settings.passive,
			subagent: true,
			model: effectiveModel,
			consolidating: false,
			observationCoverage: 0,
			reflectionCoverage: 0,
			pendingObserveTokens: 0,
			pendingReflectTokens: 0,
			observeAfterTokens: settings.observeAfterTokens,
			reflectAfterTokens: settings.reflectAfterTokens,
			activeObservationCount: 0,
			droppedObservationCount: 0,
			activePoolTokens: 0,
			observationsPoolMaxTokens: settings.observationsPoolMaxTokens,
			observationsPoolTargetTokens: settings.observationsPoolTargetTokens,
			reflectionCount: 0,
			reflectionTokens: 0,
			lastUpdatedAt: null,
			lastError: null,
			errors: [],
			observations: [],
			reflections: [],
			observationsTruncated: false,
			reflectionsTruncated: false,
		};
	}

	const ledger = (await readLedger(durable, conversation.id, context)) ?? emptyLedger();
	const active = activeObservations(ledger);
	const epochActive = epochActiveObservations(ledger);
	const dropped = new Set(ledger.droppedObservationIds);
	const scanCap = Math.max(settings.observeAfterTokens, settings.reflectAfterTokens, STATUS_PENDING_SCAN_FLOOR);
	const [pendingObserveTokens, pendingReflectTokens, consolidating] = await Promise.all([
		pendingSourceTokens(conversation, { afterCoverage: ledger.observationCoverage, stopAt: scanCap }, context),
		epochActive.length > 0 && ledger.observationCoverage > ledger.reflectionCoverage
			? pendingSourceTokens(
					conversation,
					{ afterCoverage: ledger.reflectionCoverage, maxEntryId: ledger.observationCoverage, stopAt: scanCap },
					context,
				)
			: Promise.resolve(0),
		durable.commit(async (tx) => {
			const running = await tx.scanTasks(
				{ conversationId: conversation.id, kind: ConsolidateTask.definition.name, status: "running" },
				1,
			);
			if (running.items.length > 0) return true;
			const pending = await tx.scanTasks(
				{ conversationId: conversation.id, kind: ConsolidateTask.definition.name, status: "pending" },
				1,
			);
			return pending.items.length > 0;
		}, context),
	]);

	const errors = allLedgerErrors(ledger).map((error) => ({
		phase: error.phase,
		message: error.message,
		at: error.at as EpochMs,
	}));
	const lastError = latestLedgerError(ledger);

	const selectedObservations = includeEntries
		? ledger.observations.slice(-STATUS_MAX_ENTRIES)
		: active.slice(-OVERVIEW_RECENT_OBSERVATIONS);
	const selectedReflections = includeEntries
		? ledger.reflections.slice(-STATUS_MAX_ENTRIES)
		: ledger.reflections.slice(-OVERVIEW_RECENT_REFLECTIONS);

	return {
		passive: settings.passive,
		subagent: false,
		model: effectiveModel,
		consolidating,
		observationCoverage: ledger.observationCoverage,
		reflectionCoverage: ledger.reflectionCoverage,
		pendingObserveTokens,
		pendingReflectTokens,
		observeAfterTokens: settings.observeAfterTokens,
		reflectAfterTokens: settings.reflectAfterTokens,
		activeObservationCount: active.length,
		droppedObservationCount: ledger.observations.length - active.length,
		activePoolTokens: observationPoolTokens(active),
		observationsPoolMaxTokens: settings.observationsPoolMaxTokens,
		observationsPoolTargetTokens: settings.observationsPoolTargetTokens,
		reflectionCount: ledger.reflections.length,
		reflectionTokens: reflectionPoolTokens(ledger.reflections),
		lastUpdatedAt: ledger.lastUpdatedAt !== undefined ? (ledger.lastUpdatedAt as EpochMs) : null,
		lastError: lastError
			? { phase: lastError.phase, message: lastError.message, at: lastError.at as EpochMs }
			: null,
		errors,
		observations: selectedObservations.map((observation) => ({
			id: observation.id,
			content: observation.content,
			timestamp: observation.timestamp,
			relevance: observation.relevance,
			sourceEntryIds: [...observation.sourceEntryIds],
			tokenCount: observation.tokenCount,
			dropped: dropped.has(observation.id),
		})),
		reflections: selectedReflections.map((reflection) => ({
			id: reflection.id,
			content: reflection.content,
			supportingObservationIds: [...reflection.supportingObservationIds],
			tokenCount: reflection.tokenCount,
		})),
		observationsTruncated: includeEntries && ledger.observations.length > STATUS_MAX_ENTRIES,
		reflectionsTruncated: includeEntries && ledger.reflections.length > STATUS_MAX_ENTRIES,
	};
}

export type MemorySettingsSource = {
	readonly getSettings: () => ObservationalSettings;
	readonly isReady: () => boolean;
	readonly getRevision: () => number;
	readonly subscribe: (listener: () => void) => () => void;
};

export function serveMemoryStatus(host: FacetHost<PiRoamPrincipal>, settingsSource: MemorySettingsSource): void {
	host.serve(FollowedTasks, (_params, self) => {
		const harness = self.registry(SessionHarness);
		self.retryOn(harness);
		const graph = self.follow(harness, (open: OpenHarness, observer, ctx) =>
			open.durable.observeTaskGraph(observer, ctx),
		);
		return { graph };
	});

	host.serve(
		ObservationalMemory,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			const followed = self.get(FollowedTasks, {});
			const revision = self.writable(settingsSource.getRevision());
			self.open(
				async () => {
					revision.set(settingsSource.getRevision());
					return settingsSource.subscribe(() => revision.set(settingsSource.getRevision()));
				},
				(unsubscribe) => {
					unsubscribe();
				},
			);
			const settingsRevision = self.derive([revision], ([value]) => value);
			const openReady = async (ctx: Context): Promise<OpenHarness> => {
				const open = (await until(harness, (found) => found !== undefined, ctx))!;
				if (open.closing) throw invalid("args", "observational-memory: session is closing");
				// Wait until the holding and settings parts have been applied before reading settings or resuming tasks.
				await open.ready(ctx);
				if (open.closing) throw invalid("args", "observational-memory: session is closing");
				return open;
			};
			const openConversation = async (key: Parameters<typeof conversationId>[0], ctx: Context) => {
				const open = await openReady(ctx);
				const found = await open.durable.conversation(conversationId(key), ctx);
				if (found === undefined) throw invalid("args", `observational-memory: no conversation ${key} here`);
				return { durable: open.durable, conversation: found };
			};
			return {
				tasks: () => followed.graph,
				settingsRevision: () => settingsRevision,
				status: async ({ conversation, includeEntries }, ctx) => {
					const { durable, conversation: found } = await openConversation(conversation, ctx);
					return buildMemoryStatus(durable, found, settingsSource.getSettings(), ctx, { includeEntries });
				},
				consolidate: async ({ conversation }, ctx) => {
					const open = (await until(harness, (found) => found !== undefined, ctx))!;
					if (open.closing) return { started: false, reason: "closing" as const };
					await open.ready(ctx);
					if (open.closing) return { started: false, reason: "closing" as const };
					if (!settingsSource.isReady()) return { started: false, reason: "not_ready" as const };
					const settings = settingsSource.getSettings();
					if (settings.passive) return { started: false, reason: "passive" as const };
					const found = await open.durable.conversation(conversationId(conversation), ctx);
					if (found === undefined) throw invalid("args", `observational-memory: no conversation ${conversation} here`);
					if (await isSubagentConversation(open.durable, found.id, ctx)) {
						return { started: false, reason: "subagent" as const };
					}
					const ledger = (await readLedger(open.durable, found.id, ctx)) ?? emptyLedger();
					if (!(await hasPendingConsolidationWork(found, ledger, ctx))) {
						return { started: false, reason: "nothing_pending" as const };
					}
					const taskId = await scheduleBackgroundConsolidation(
						open.durable,
						found.id,
						toMemoryInput(settings, true),
						ctx,
					);
					return taskId !== undefined
						? { started: true, reason: "started" as const }
						: { started: false, reason: "already_running" as const };
				},
			};
		},
		{ admit: admitBySessionAccess(ObservationalMemory) },
	);
}

export default defineFacet((host) => {
	let activeSettings: ObservationalSettings = DEFAULTS;
	let settingsReady = false;
	let revision = 0;
	const listeners = new Set<() => void>();

	serveMemoryStatus(host, {
		getSettings: () => activeSettings,
		isReady: () => settingsReady,
		getRevision: () => revision,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	});

	contribute(host, observationalPlugin.id("memory"), (self) => {
		const harness = self.registry(SessionHarness);

		thingHarness(self, ObservationalSettingsKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			const settings: ObservationalSettings =
				read === undefined
					? DEFAULTS
					: {
							observeAfterTokens: read.observeAfterTokens.value,
							reflectAfterTokens: read.reflectAfterTokens.value,
							observationsPoolMaxTokens: read.observationsPoolMaxTokens.value,
							observationsPoolTargetTokens: read.observationsPoolTargetTokens.value,
							agentMaxTokens: read.agentMaxTokens.value,
							passive: read.passive.value,
							model: read.model.value,
						};
			activeSettings = settings;
			settingsReady = true;
			revision++;
			for (const listener of listeners) listener();
			const input = toMemoryInput(settings);
			return {
				tools: [createRecallTool()],
				tasks: [ConsolidateTask],
				hooks: [
					hook(GenerationTask, {
						// Runs off `onRunEnd` so consolidation never holds `pi.live.run` open or delays follow-up messages.
						onRunEnd: (end, api) => {
							if (settings.passive) return;
							if (end.kind !== "answered" || end.cut !== undefined) return;
							const open = harness.value;
							if (open === undefined || open.closing) return;
							void (async () => {
								if (await isSubagentConversation(open.durable, api.conversationId, BACKGROUND_CONTEXT)) return;
								const ledger = (await readLedger(api, api.conversationId, BACKGROUND_CONTEXT)) ?? emptyLedger();
								if (!(await needsConsolidation(api, ledger, settings, BACKGROUND_CONTEXT, api.now()))) return;
								await scheduleBackgroundConsolidation(
									open.durable,
									api.conversationId,
									input,
									BACKGROUND_CONTEXT,
								);
							})().catch((error: unknown) => {
								reportError(
									"observational-memory: scheduling background consolidation",
									error,
									BACKGROUND_CONTEXT,
								);
							});
						},
					}),
					hook(CompactionTask, {
						beforeCompact: createBeforeCompactHook(
							() => activeSettings,
							() => harness.value?.durable,
						),
					}),
				],
				// A setting change gives the part again, so the next request runs with the new values.
				again:
					read === undefined
						? undefined
						: againWhen<unknown, unknown>(
								[
									read.observeAfterTokens,
									read.reflectAfterTokens,
									read.observationsPoolMaxTokens,
									read.observationsPoolTargetTokens,
									read.agentMaxTokens,
									read.passive,
									read.model,
								],
								(value) => value,
							),
			};
		});
	});
});
