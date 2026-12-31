import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT, openStore, sqliteBackend } from "@earendil-works/pi-roam/v1";
import { openNodeSqliteDatabase } from "@earendil-works/pi-roam/v1/server";
import {
	AssistantEntry,
	type AssistantMessage,
	CompactionEntry,
	CompactionTask,
	type Conversation,
	createRegistry,
	defineExtension,
	type EntryId,
	Harness,
	hook,
	MemoryStorage,
	type Model,
	type Models,
	type Storage,
	StoreStorage,
	SystemEntry,
	UsageDoc,
	UserEntry,
} from "@earendil-works/pi-roam/v1/worker";
import { DEFAULTS, type ObservationalSettings } from "../config.ts";
import {
	ConsolidateTask,
	catchUpObserver,
	type MemoryInput,
	newestRenderableSourceId,
	OBSERVER_CHUNK_MAX_TOKENS,
	scheduleBackgroundConsolidation,
	sourceEntriesInRange,
} from "../consolidate.ts";
import { LedgerDoc, LegacyLedgerDoc, readLedger } from "../ledger.ts";
import { MEMORY_SECTIONS, memoryRoute } from "../memory-route.ts";
import {
	buildMemoryStatus,
	createBeforeCompactHook,
	createRecallTool,
	isSubagentConversation,
} from "../worker.ts";

const TEST_MODEL: Model<"openai-completions"> = {
	id: "test-model",
	name: "Test Model",
	api: "openai-completions",
	provider: "test",
	baseUrl: "http://localhost",
	reasoning: false,
	input: ["text"],
	cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200_000,
	maxTokens: 16_000,
};

function makeUsage(input = 100, output = 50) {
	return {
		input,
		output,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: input + output,
		cost: { input: 0.0001, output: 0.0001, cacheRead: 0, cacheWrite: 0, total: 0.0002 },
	};
}

function assistantReply(text: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: TEST_MODEL.api,
		provider: TEST_MODEL.provider,
		model: TEST_MODEL.id,
		usage: makeUsage(),
		stopReason: "stop",
		timestamp: 1_700_000_000_000,
		...overrides,
	};
}

type CompleteHandler = (
	system: string,
	user: string,
	options?: { signal?: AbortSignal },
) => AssistantMessage | Promise<AssistantMessage>;

function fakeModels(
	handler: CompleteHandler,
	model: Model<never> = TEST_MODEL as unknown as Model<never>,
): { models: Models; calls: { system: string; user: string }[] } {
	const calls: { system: string; user: string }[] = [];
	const models = {
		getProviders: () => [model.provider],
		getModels: (provider: string) => (provider === model.provider ? [model] : []),
		getModel: (provider: string, id: string) =>
			provider === model.provider && id === model.id ? model : undefined,
		getAuth: async () => undefined,
		completeSimple: async (
			_model: Model<never>,
			context: { systemPrompt?: string; messages: { content: unknown }[] },
			options?: { signal?: AbortSignal },
		) => {
			const system = context.systemPrompt ?? "";
			const user = context.messages
				.map((msg) => {
					const content = msg.content;
					return Array.isArray(content)
						? content.map((b: { text?: string }) => b.text ?? "").join("\n")
						: typeof content === "string"
							? content
							: "";
				})
				.join("\n");
			calls.push({ system, user });
			return handler(system, user, options);
		},
	} as unknown as Models;
	return { models, calls };
}

function defaultInput(overrides: Partial<MemoryInput> = {}): MemoryInput {
	return {
		observeAfterTokens: 50,
		reflectAfterTokens: 50,
		observationsPoolMaxTokens: 20_000,
		observationsPoolTargetTokens: 10_000,
		agentMaxTokens: 4_000,
		...overrides,
	};
}

async function openTestHarness(options: {
	handler: CompleteHandler;
	settings?: ObservationalSettings;
	reports?: unknown[];
	withCompactionHook?: boolean;
	now?: () => number;
	storage?: Storage;
	model?: Model<never>;
}) {
	const { models, calls } = fakeModels(options.handler, options.model);
	const settings = options.settings ?? { ...DEFAULTS, observeAfterTokens: 50, reflectAfterTokens: 50 };
	const registry = createRegistry();
	let harnessRef: Harness | undefined;
	const extension = defineExtension({
		name: "test.om",
		tasks: [ConsolidateTask],
		tools: [createRecallTool()],
		hooks: options.withCompactionHook
			? [
					hook(CompactionTask, {
						beforeCompact: createBeforeCompactHook(
							() => settings,
							() => harnessRef,
						),
					}),
				]
			: [],
	});
	registry.install(extension);
	const harness = await Harness.open(
		options.storage ?? new MemoryStorage(),
		{
			models,
			registry,
			settings: {
				extensions: [extension],
				compaction: { enabled: true, reserveTokens: 1000, keepRecentTokens: 100, backgroundTokens: 0 },
			},
			now: options.now ?? (() => 1_700_000_000_000),
			onReport: (error) => {
				options.reports?.push(error);
			},
		},
		BACKGROUND_CONTEXT,
	);
	harnessRef = harness;
	const root = await harness.root(BACKGROUND_CONTEXT, {
		agent: { model: { provider: TEST_MODEL.provider, modelId: TEST_MODEL.id } },
	});
	return { harness, root, calls, models };
}

async function appendUserText(conversation: Conversation, text: string): Promise<EntryId> {
	return conversation.commit(async (tx) => {
		const record = await tx.appendEntry(UserEntry, conversation.id, {
			model: [{ role: "user", content: [{ type: "text", text }], timestamp: 1_700_000_000_000 }],
		});
		return record.id;
	}, BACKGROUND_CONTEXT);
}

async function appendAssistantText(conversation: Conversation, text: string): Promise<EntryId> {
	return conversation.commit(async (tx) => {
		const msg = assistantReply(text);
		const record = await tx.appendEntry(AssistantEntry, conversation.id, {
			model: [msg],
		});
		return record.id;
	}, BACKGROUND_CONTEXT);
}

describe("observational memory durable integration", () => {
	it("drains multi-chunk observer backlogs, caps reflector at observationCoverage, gates dropper on same-run reflection, and records usage", async () => {
		let observerCount = 0;
		let reflectorCount = 0;
		let dropperCount = 0;
		const { harness, root } = await openTestHarness({
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					observerCount++;
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					const firstId = ids[0]!;
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 12:00",
									content: `Captured chunk ${observerCount} ${"detail ".repeat(40)}`.trim(),
									relevance: "medium",
									sourceEntryIds: [firstId],
								},
							],
						}),
					);
				}
				if (system.includes("reflection agent")) {
					reflectorCount++;
					const obsIds = [...user.matchAll(/\[([a-f0-9]{12})\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							reflections: [
								{
									content: "User is building a large multi-chunk system.",
									supportingObservationIds: [obsIds[0]!],
								},
							],
						}),
					);
				}
				if (system.includes("drop")) {
					dropperCount++;
					const activeSection = user.split("## Active observations")[1] ?? "";
					const obsIds = [...activeSection.matchAll(/\[([a-f0-9]{12})\]/g)].map((m) => m[1]!);
					return assistantReply(JSON.stringify({ dropIds: [obsIds[0]!] }));
				}
				return assistantReply("{}");
			},
		});
		try {
			// Two ~45k-token entries (>60k combined -> 2 observer chunks) + one small tail entry (<50 tokens threshold won't stop chunk 2).
			await appendUserText(root, "A".repeat(180_000));
			const secondId = await appendUserText(root, "B".repeat(180_000));

			const input = defaultInput({
				observeAfterTokens: 50,
				reflectAfterTokens: 50,
				observationsPoolMaxTokens: 20,
				observationsPoolTargetTokens: 10,
			});
			const taskId = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			const settled = await harness.waitForTask(taskId, BACKGROUND_CONTEXT);
			assert.equal(settled.state.outcome.status, "completed");

			assert.equal(observerCount, 2, "observer should drain both 60k chunks in one run");
			assert.equal(reflectorCount, 1, "reflector should run once after observer");
			assert.equal(dropperCount, 1, "dropper should run after same-run reflection when pool exceeds cap");

			const ledger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok(ledger !== undefined);
			assert.equal(ledger.observationCoverage, secondId);
			assert.equal(ledger.reflectionCoverage, secondId);
			assert.equal(ledger.observations.length, 2);
			assert.equal(ledger.reflections.length, 1);
			assert.equal(ledger.droppedObservationIds.length, 1);
			assert.equal(ledger.lastError, null);

			const usage = await harness.snapshot(UsageDoc, root.id, BACKGROUND_CONTEXT);
			const modelUsage = usage?.models[`${TEST_MODEL.provider}/${TEST_MODEL.id}`];
			assert.ok(modelUsage !== undefined, "model usage must be recorded on UsageDoc");
			assert.equal(modelUsage.totalTokens, 4 * 150, "4 model calls x 150 total tokens");

			// Second run with pool still over cap (1 active obs > 20 tokens) but NO new source entries for reflector:
			// dropper must NOT run without a fresh same-run reflection.
			const taskId2 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(taskId2, BACKGROUND_CONTEXT);
			assert.equal(reflectorCount, 1);
			assert.equal(dropperCount, 1, "dropper must not run when reflector did not succeed in this run");
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("never advances reflectionCoverage past observationCoverage and reports/records observer failures", async () => {
		const reports: unknown[] = [];
		let shouldFail = true;
		let now = 1_700_000_000_000;
		const { harness, root } = await openTestHarness({
			reports,
			now: () => now,
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					if (shouldFail) {
						return assistantReply("", { stopReason: "error", errorMessage: "invalid schema response" });
					}
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 12:05",
									content: "Recovered observation after retry.",
									relevance: "high",
									sourceEntryIds: [ids[0]!],
								},
							],
						}),
					);
				}
				return assistantReply(JSON.stringify({ reflections: [] }));
			},
		});
		try {
			const e1 = await appendUserText(root, "initial fact ".repeat(30));
			// Seed an existing active observation covering e1 so reflector would be eligible if it forgot to cap at observationCoverage.
			await root.commit(async (tx) => {
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "111111111111",
					content: "Earlier observed fact.",
					timestamp: "2026-12-30 12:00",
					relevance: "high",
					sourceEntryIds: [String(e1)],
					tokenCount: 10,
				});
				draft.observationCoverage = e1;
				draft.reflectionCoverage = 0;
			}, BACKGROUND_CONTEXT);

			const e2 = await appendUserText(root, "large unobserved turn ".repeat(100));
			const input = defaultInput({ observeAfterTokens: 50, reflectAfterTokens: 200 });
			const t1 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);

			const afterFail = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok(afterFail !== undefined);
			assert.equal(afterFail.observationCoverage, e1, "failed observer must not advance observationCoverage");
			assert.ok(
				afterFail.reflectionCoverage <= afterFail.observationCoverage,
				`reflectionCoverage (${afterFail.reflectionCoverage}) must never exceed observationCoverage (${afterFail.observationCoverage})`,
			);
			assert.equal(afterFail.lastError?.phase, "observer");
			assert.match(afterFail.lastError?.message ?? "", /invalid schema response/);
			assert.ok(reports.length >= 1, "observer failure must be reported via runtime.report");

			// Next run after backoff window succeeds and clears lastError.
			shouldFail = false;
			now += 60_000;
			const t2 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t2, BACKGROUND_CONTEXT);

			const afterRecover = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok(afterRecover !== undefined);
			assert.equal(afterRecover.observationCoverage, e2);
			assert.equal(afterRecover.lastError, null);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("ignores non-source and empty entries in beforeCompact and runs bounded catch-up observer when unobserved source exists", async () => {
		let observerCalls = 0;
		const { harness, root } = await openTestHarness({
			withCompactionHook: true,
			settings: { ...DEFAULTS, observeAfterTokens: 10_000, reflectAfterTokens: 20_000 },
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					observerCalls++;
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 12:10",
									content: "User confirmed deployment target is staging.",
									relevance: "high",
									sourceEntryIds: [ids[0]!],
								},
							],
						}),
					);
				}
				return assistantReply("DEFAULT COMPACTION SHOULD NOT RUN");
			},
		});
		try {
			const e1 = await appendUserText(root, "We are deploying to staging.");
			const e2 = await appendAssistantText(root, "Understood, targeting staging.");
			// Non-source system entry + empty assistant entry after e2.
			await root.commit(async (tx) => {
				await tx.appendEntry(SystemEntry, root.id, { model: [] });
				const emptyMsg = assistantReply("");
				await tx.appendEntry(AssistantEntry, root.id, { model: [emptyMsg] });
			}, BACKGROUND_CONTEXT);
			// Seed ledger covered through e2.
			await root.commit(async (tx) => {
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "aaaaaaaaaaaa",
					content: "User is deploying to staging.",
					timestamp: "2026-12-30 12:00",
					relevance: "high",
					sourceEntryIds: [String(e1)],
					tokenCount: 10,
				});
				draft.observationCoverage = e2;
			}, BACKGROUND_CONTEXT);

			// Add a small unobserved source entry e5 (well below 10k observeAfterTokens) + kept tail entries so selectCut compacts e1..e5.
			const e5 = await appendUserText(root, "Also keep database backups enabled.");
			await appendAssistantText(root, "Noted, backups stay enabled.");
			await appendUserText(root, "Recent tail turn ".repeat(80));
			await appendAssistantText(root, "Recent tail reply ".repeat(80));

			const compactId = await root.compact(undefined, BACKGROUND_CONTEXT);
			const settled = await harness.waitForTask(compactId, BACKGROUND_CONTEXT);
			assert.equal(settled.state.outcome.status, "completed");
			assert.equal(observerCalls, 1, "catch-up observer should observe the small gap before compacting");

			const ledger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok(ledger !== undefined);
			assert.ok(ledger.observationCoverage >= e5);

			const view = await root.context(BACKGROUND_CONTEXT);
			const summaryEntry = view.entries.find((e) => e.kind === "pi.compaction");
			assert.ok(summaryEntry !== undefined, "compaction entry should be placed");
			const summaryText = JSON.stringify(summaryEntry.model);
			assert.match(summaryText, /User confirmed deployment target is staging/);
			assert.ok(!summaryText.includes("DEFAULT COMPACTION SHOULD NOT RUN"));
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("delegates to default compaction when passive or when catch-up observer fails, recording catch_up error", async () => {
		let observerAttempts = 0;
		let defaultSummarizerCalls = 0;
		const { harness: passiveHarness, root: passiveRoot } = await openTestHarness({
			withCompactionHook: true,
			settings: { ...DEFAULTS, passive: true },
			handler: (system) => {
				if (system.includes("observation agent")) {
					observerAttempts++;
					return assistantReply(JSON.stringify({ observations: [] }));
				}
				defaultSummarizerCalls++;
				return assistantReply("DEFAULT SUMMARY PASSIVE");
			},
		});
		try {
			await appendUserText(passiveRoot, "Unobserved passive turn.");
			await appendAssistantText(passiveRoot, "Reply.");
			await appendUserText(passiveRoot, "Recent tail turn ".repeat(80));
			await appendAssistantText(passiveRoot, "Recent tail reply ".repeat(80));
			const cid = await passiveRoot.compact(undefined, BACKGROUND_CONTEXT);
			await passiveHarness.waitForTask(cid, BACKGROUND_CONTEXT);
			assert.equal(observerAttempts, 0, "passive mode must not invoke catch-up observer");
			assert.equal(defaultSummarizerCalls, 1, "passive mode with unobserved source delegates to default summarizer");
		} finally {
			await passiveHarness.close(BACKGROUND_CONTEXT);
		}

		let failObserverAttempts = 0;
		let failFallbackCalls = 0;
		const { harness: failHarness, root: failRoot } = await openTestHarness({
			withCompactionHook: true,
			settings: { ...DEFAULTS, passive: false },
			handler: (system) => {
				if (system.includes("observation agent")) {
					failObserverAttempts++;
					return assistantReply("", { stopReason: "error", errorMessage: "model rejected prompt" });
				}
				failFallbackCalls++;
				return assistantReply("DEFAULT SUMMARY FALLBACK");
			},
		});
		try {
			await appendUserText(failRoot, "Unobserved turn before failing catch-up.");
			await appendAssistantText(failRoot, "Reply.");
			await appendUserText(failRoot, "Recent tail turn ".repeat(80));
			await appendAssistantText(failRoot, "Recent tail reply ".repeat(80));
			const cid = await failRoot.compact(undefined, BACKGROUND_CONTEXT);
			await failHarness.waitForTask(cid, BACKGROUND_CONTEXT);
			assert.equal(failObserverAttempts, 1);
			assert.equal(failFallbackCalls, 1, "failed catch-up must fall back safely to default summarizer");
			const ledger = await readLedger(failHarness, failRoot.id, BACKGROUND_CONTEXT);
			assert.equal(ledger?.observationCoverage, 0);
			assert.equal(ledger?.lastError?.phase, "catch_up");
			assert.match(ledger?.lastError?.message ?? "", /model rejected prompt/);
		} finally {
			await failHarness.close(BACKGROUND_CONTEXT);
		}
	});

	it("preserves ledger state on fork (rewindable/asOf) and adopts LegacyLedgerDoc transparently", async () => {
		const { harness, root } = await openTestHarness({
			handler: () => assistantReply(JSON.stringify({ observations: [] })),
		});
		try {
			const e1 = await appendUserText(root, "First message");
			await root.commit(async (tx) => {
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "aaaaaaaaaaaa",
					content: "Before fork fact.",
					timestamp: "2026-12-30 12:00",
					relevance: "high",
					sourceEntryIds: [String(e1)],
					tokenCount: 10,
				});
				draft.observationCoverage = e1;
			}, BACKGROUND_CONTEXT);

			const e2 = await appendUserText(root, "Second message after fork point");
			await root.commit(async (tx) => {
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "bbbbbbbbbbbb",
					content: "After fork fact.",
					timestamp: "2026-12-30 12:05",
					relevance: "high",
					sourceEntryIds: [String(e2)],
					tokenCount: 10,
				});
				draft.observationCoverage = e2;
			}, BACKGROUND_CONTEXT);

			// Fork at e1: Wait — e1 was committed before the first LedgerDoc commit, so fork at e2's predecessor (after first LedgerDoc commit).
			const forkPoint = await appendAssistantText(root, "Anchor after first ledger commit");
			await root.commit(async (tx) => {
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "cccccccccccc",
					content: "Only on parent after anchor.",
					timestamp: "2026-12-30 12:10",
					relevance: "medium",
					sourceEntryIds: [String(forkPoint)],
					tokenCount: 10,
				});
				draft.observationCoverage = forkPoint;
			}, BACKGROUND_CONTEXT);

			const child = await root.fork(forkPoint, { ownership: { kind: "ownerless" } }, BACKGROUND_CONTEXT);
			const childLedger = await readLedger(harness, child.id, BACKGROUND_CONTEXT);
			assert.ok(childLedger !== undefined);
			assert.deepEqual(
				childLedger.observations.map((o) => o.id),
				["aaaaaaaaaaaa", "bbbbbbbbbbbb"],
				"fork must keep observations as of fork point and exclude later parent observations",
			);

			// Legacy adoption test on a fresh conversation carrying only LegacyLedgerDoc.
			const legacyConv = await harness.createConversation({ ownership: { kind: "ownerless" } }, BACKGROUND_CONTEXT);
			const le1 = await appendUserText(legacyConv, "legacy turn ".repeat(30));
			await legacyConv.commit(async (tx) => {
				const legacy = await tx.doc(LegacyLedgerDoc, legacyConv.id);
				legacy.observations.push({
					id: "dddddddddddd",
					content: "Legacy fact preserved.",
					timestamp: "2026-12-29 10:00",
					relevance: "high",
					sourceEntryIds: [String(le1)],
					tokenCount: 10,
				});
				legacy.observationCoverage = le1;
			}, BACKGROUND_CONTEXT);

			const readBefore = await readLedger(harness, legacyConv.id, BACKGROUND_CONTEXT);
			assert.equal(readBefore?.observations[0]?.id, "dddddddddddd");

			await appendUserText(legacyConv, "new turn after upgrade ".repeat(40));
			const tid = await legacyConv.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 50 }), {
						ownership: { kind: "conversation" },
						conversationId: legacyConv.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(tid, BACKGROUND_CONTEXT);

			const v2 = await harness.snapshot(LedgerDoc, legacyConv.id, BACKGROUND_CONTEXT);
			assert.equal(v2?.observations[0]?.id, "dddddddddddd", "legacy observation must be adopted into LedgerDoc v2");
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("reads entries across compaction boundaries, deduplicates single-flight background consolidation, and recalls raw source entries by id", async () => {
		const { harness, root } = await openTestHarness({
			handler: () => assistantReply(JSON.stringify({ observations: [] })),
		});
		try {
			const e1 = await appendUserText(root, "Secret architecture constraint: Postgres 17 with pgvector.");
			const e2 = await appendAssistantText(root, "Confirmed Postgres 17 with pgvector.");
			const e3 = await appendUserText(root, "After compaction boundary.");

			// Place a compaction head at e3 so active context() no longer contains e1 or e2.
			await root.commit(async (tx) => {
				await tx.appendEntry(CompactionEntry, root.id, {
					data: { reason: "manual" },
					head: e3,
					model: [{ role: "user", content: [{ type: "text", text: "compacted" }], timestamp: 1_700_000_000_000 }],
				});
				const draft = await tx.doc(LedgerDoc, root.id);
				draft.observations.push({
					id: "123456abcdef",
					content: "Database is Postgres 17 with pgvector.",
					timestamp: "2026-12-30 12:00",
					relevance: "critical",
					sourceEntryIds: [String(e1), String(e2)],
					tokenCount: 12,
				});
				draft.reflections.push({
					id: "fedcba654321",
					content: "Project uses Postgres 17 + pgvector.",
					supportingObservationIds: ["123456abcdef"],
					tokenCount: 10,
				});
				draft.droppedObservationIds.push("123456abcdef");
				draft.observationCoverage = e2;
			}, BACKGROUND_CONTEXT);

			// sourceEntriesInRange must still read e1 and e2 even though compaction head is e3.
			const scanned = await sourceEntriesInRange(root, { afterCoverage: 0, maxTokens: 60_000 }, BACKGROUND_CONTEXT);
			assert.deepEqual(
				scanned.entries.map((e) => e.id),
				[e1, e2, e3],
			);

			// Single-flight background consolidation: calling twice concurrently creates only one live task.
			const [first, second] = await Promise.all([
				scheduleBackgroundConsolidation(harness, root.id, defaultInput(), BACKGROUND_CONTEXT),
				scheduleBackgroundConsolidation(harness, root.id, defaultInput(), BACKGROUND_CONTEXT),
			]);
			assert.equal(
				Number(first !== undefined) + Number(second !== undefined),
				1,
				"only one single-flight task should spawn",
			);
			const spawnedId = first ?? second;
			if (spawnedId !== undefined) await harness.waitForTask(spawnedId, BACKGROUND_CONTEXT);

			// recall_observations by reflection ID must resolve supporting dropped observation AND fetch original pre-compaction source entries e1 & e2!
			const recallTool = createRecallTool();
			const fakeApi = {
				conversationId: root.id,
				snapshot: harness.snapshot.bind(harness),
				commit: root.commit.bind(root),
			};
			const byReflection = await recallTool.execute({ query: "fedcba654321" }, fakeApi as never, BACKGROUND_CONTEXT);
			const reflectionText = (byReflection.output ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n");
			assert.match(reflectionText, /fedcba654321/);
			assert.match(reflectionText, /\[dropped\]/);
			assert.match(reflectionText, /\[Source entry id: \d+\]/);
			assert.match(reflectionText, /Secret architecture constraint: Postgres 17 with pgvector/);

			// Status computation includes pending tokens, counts, coverage, and settings.
			const status = await buildMemoryStatus(harness, root, DEFAULTS, BACKGROUND_CONTEXT);
			assert.equal(status.observations.length, 1);
			assert.equal(status.activeObservationCount, 0);
			assert.equal(status.droppedObservationCount, 1);
			assert.equal(status.reflections.length, 1);
			assert.equal(status.observationCoverage, e2);
			assert.ok(status.pendingObserveTokens > 0);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("parses and formats memory pane routes safely", () => {
		assert.deepEqual(memoryRoute.parse([]), { value: "overview", inner: [] });
		for (const section of MEMORY_SECTIONS) {
			assert.deepEqual(memoryRoute.parse([section]), { value: section, inner: [] });
		}
		assert.equal(memoryRoute.parse(["unknown"]), undefined);
		assert.equal(memoryRoute.parse(["overview", "extra"]), undefined);
		assert.deepEqual(memoryRoute.format("overview"), []);
		assert.deepEqual(memoryRoute.format("observations"), ["observations"]);
	});

	it("filters non-source and empty entries in newestRenderableSourceId", () => {
		const id = newestRenderableSourceId([
			{
				id: 1 as EntryId,
				kind: "pi.user",
				model: [{ role: "user", content: [{ type: "text", text: "real content" }], timestamp: 0 }],
			},
			{
				id: 2 as EntryId,
				kind: "pi.system",
				model: [{ role: "user", content: [{ type: "text", text: "ignored" }], timestamp: 0 }],
			},
			{
				id: 3 as EntryId,
				kind: "pi.assistant",
				model: [assistantReply("   ")],
			},
		]);
		assert.equal(id, 1);
	});

	it("preserves handoff text and excludes pre-handoff memories on compaction after pi.reset", async () => {
		const { harness, root } = await openTestHarness({
			withCompactionHook: true,
			settings: { ...DEFAULTS, observeAfterTokens: 50, reflectAfterTokens: 50 },
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					const content = user.includes("[Handoff @")
						? "Handoff focus: migrate billing webhooks to v2."
						: user.includes("pre-handoff secret")
							? "Pre-handoff legacy topic."
							: "Post-handoff webhook endpoint implemented.";
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 14:00",
									content,
									relevance: "high",
									sourceEntryIds: [ids[0]!],
								},
							],
						}),
					);
				}
				return assistantReply("DEFAULT SHOULD NOT RUN");
			},
		});
		try {
			await appendUserText(root, "Old pre-handoff secret architecture discussion.");
			await appendAssistantText(root, "Noted pre-handoff details.");
			const t1 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ force: true }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);

			// Handoff creates a `pi.reset` entry carrying the handoff text.
			await root.reset("Handoff: migrate billing webhooks to v2.", BACKGROUND_CONTEXT);
			await appendUserText(root, "Implemented webhook endpoint.");
			await appendAssistantText(root, "Verified webhook signature check.");
			await appendUserText(root, "Recent tail turn ".repeat(80));
			await appendAssistantText(root, "Recent tail reply ".repeat(80));

			const compactId = await root.compact(undefined, BACKGROUND_CONTEXT);
			const settled = await harness.waitForTask(compactId, BACKGROUND_CONTEXT);
			assert.equal(settled.state.outcome.status, "completed");

			const view = await root.context(BACKGROUND_CONTEXT);
			const summaryEntry = view.entries.find((e) => e.kind === "pi.compaction");
			assert.ok(summaryEntry !== undefined);
			const summaryText = JSON.stringify(summaryEntry.model);
			assert.match(summaryText, /Handoff focus: migrate billing webhooks to v2/);
			assert.ok(!summaryText.includes("Pre-handoff legacy topic"), "pre-handoff memory must not leak after reset");
			assert.ok(!summaryText.includes("DEFAULT SHOULD NOT RUN"));

			// Recall tool can still search pre-handoff memories.
			const recallTool = createRecallTool();
			const recalled = await recallTool.execute(
				{ query: "Pre-handoff" },
				{ conversationId: root.id, snapshot: harness.snapshot.bind(harness), commit: root.commit.bind(root) } as never,
				BACKGROUND_CONTEXT,
			);
			const recalledText = (recalled.output ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n");
			assert.match(recalledText, /Pre-handoff legacy topic/);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("does not stall when a small chunk precedes a large entry or when observeAfterTokens exceeds 60k", async () => {
		let observerCalls = 0;
		const { harness, root } = await openTestHarness({
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					observerCalls++;
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 14:10",
									content: `Observed chunk ${observerCalls}`,
									relevance: "medium",
									sourceEntryIds: [ids[0]!],
								},
							],
						}),
					);
				}
				return assistantReply(JSON.stringify({ reflections: [] }));
			},
		});
		try {
			// ~5k tokens followed by ~58k tokens -> chunk 1 closes at ~5k with hasMore=true; total backlog is ~63k >= 10k.
			await appendUserText(root, "S".repeat(20_000));
			const bigId = await appendUserText(root, "L".repeat(232_000));

			const t1 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 10_000, reflectAfterTokens: 500_000 }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);
			assert.equal(observerCalls, 2, "observer must drain both chunks instead of stalling on 5k < 10k");
			const ledger1 = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(ledger1?.observationCoverage, bigId);

			// Threshold above 60k (70k) with ~80k backlog must also progress instead of stalling forever.
			observerCalls = 0;
			await appendUserText(root, "X".repeat(160_000));
			const lastBigId = await appendUserText(root, "Y".repeat(160_000));
			const t2 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 70_000, reflectAfterTokens: 500_000 }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t2, BACKGROUND_CONTEXT);
			assert.ok(observerCalls >= 1, "observeAfterTokens > 60k must still drain chunks when total backlog >= threshold");
			const ledger2 = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok((ledger2?.observationCoverage ?? 0) > bigId);
			assert.ok((ledger2?.observationCoverage ?? 0) <= lastBigId);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("fails without advancing coverage when all observations or reflections are invalid and blocks dropper", async () => {
		let mode: "all-bad-obs" | "numeric-id-obs" | "all-bad-ref" = "all-bad-obs";
		let dropperCalls = 0;
		let now = 1_700_000_000_000;
		const { harness, root } = await openTestHarness({
			now: () => now,
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					if (mode === "all-bad-obs") {
						return assistantReply(
							JSON.stringify({
								observations: [
									{ timestamp: "2026-12-30 14:20", content: "Invented ref", relevance: "high", sourceEntryIds: ["999999"] },
								],
							}),
						);
					}
					return assistantReply(
						JSON.stringify({
							observations: [
								{
									timestamp: "2026-12-30 14:21",
									content: "Numeric id\nwith newline",
									relevance: "high",
									sourceEntryIds: [Number(ids[0]!), "999999"],
								},
							],
						}),
					);
				}
				if (system.includes("reflection agent")) {
					return assistantReply(
						JSON.stringify({
							reflections: [{ content: "Bad support", supportingObservationIds: ["000000000000"] }],
						}),
					);
				}
				if (system.includes("drop")) {
					dropperCalls++;
					return assistantReply(JSON.stringify({ dropIds: [] }));
				}
				return assistantReply("{}");
			},
		});
		try {
			const e1 = await appendUserText(root, "Important user decision ".repeat(30));
			const input = defaultInput({
				observeAfterTokens: 20,
				reflectAfterTokens: 20,
				observationsPoolMaxTokens: 1,
				observationsPoolTargetTokens: 1,
			});

			// 1. All observations rejected -> error recorded, coverage stays 0.
			const t1 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);
			const afterBadObs = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(afterBadObs?.observationCoverage, 0, "all-invalid observations must not advance coverage");
			assert.match(afterBadObs?.lastError?.message ?? "", /no valid observations/);

			// 2. Numeric source id + mixed invalid id + newline normalizes cleanly; then all-bad reflections fail and block dropper!
			mode = "numeric-id-obs";
			now += 60_000;
			const t2 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t2, BACKGROUND_CONTEXT);
			const afterNorm = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(afterNorm?.observationCoverage, e1);
			assert.equal(afterNorm?.observations.length, 1);
			assert.equal(afterNorm?.observations[0]?.content, "Numeric id with newline");
			assert.deepEqual(afterNorm?.observations[0]?.sourceEntryIds, [String(e1)]);
			assert.equal(afterNorm?.reflectionCoverage, 0, "all-invalid reflections must not advance reflectionCoverage");
			assert.equal(afterNorm?.lastError?.phase, "reflector");
			assert.match(afterNorm?.lastError?.message ?? "", /no valid reflections/);
			assert.equal(dropperCalls, 0, "dropper must not run when reflections failed");
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("backs off repeated failures, halves chunk cap on stopReason length, and bypasses backoff when forced", async () => {
		let now = 1_700_000_000_000;
		let observerCalls = 0;
		let failWithLength = true;
		const { harness, root } = await openTestHarness({
			now: () => now,
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					observerCalls++;
					if (failWithLength) {
						return assistantReply("", { stopReason: "length" });
					}
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{ timestamp: "2026-12-30 14:30", content: "Observed after shrink.", relevance: "medium", sourceEntryIds: [ids[0]!] },
							],
						}),
					);
				}
				return assistantReply(JSON.stringify({ reflections: [] }));
			},
		});
		try {
			await appendUserText(root, "Chunk content ".repeat(50));
			const input = defaultInput({ observeAfterTokens: 20, reflectAfterTokens: 500_000 });

			const t1 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);
			assert.equal(observerCalls, 1);
			const afterLength = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(afterLength?.observerFailure?.attempts, 1);
			assert.equal(afterLength?.observerFailure?.nextChunkMaxTokens, Math.floor(OBSERVER_CHUNK_MAX_TOKENS / 2));

			// Running again inside backoff window makes zero model calls.
			now += 5_000;
			const t2 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, input, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t2, BACKGROUND_CONTEXT);
			assert.equal(observerCalls, 1, "backoff must suppress repeated calls within window");

			// Forced run bypasses backoff AND threshold and clears failure state on success.
			failWithLength = false;
			const t3 = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, { ...input, observeAfterTokens: 500_000, force: true }, {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t3, BACKGROUND_CONTEXT);
			assert.equal(observerCalls, 2);
			const afterForce = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(afterForce?.observerFailure, null);
			assert.equal(afterForce?.lastError, null);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("sizes the observer chunk to the provider's declared prompt byte budget", async () => {
		const budgetBytes = 12_000;
		const budgeted = {
			...TEST_MODEL,
			compat: { promptBudgetBytes: budgetBytes },
		} as unknown as Model<never>;
		const prompts: string[] = [];
		const { harness, root } = await openTestHarness({
			model: budgeted,
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					prompts.push(`System:\n${system}\n\nUser:\n${user}`);
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: ids.map((id) => ({
								timestamp: "2026-12-30 14:30",
								content: "Observed under the byte budget.",
								relevance: "medium",
								sourceEntryIds: [id],
							})),
						}),
					);
				}
				return assistantReply(JSON.stringify({ reflections: [], dropIds: [] }));
			},
		});
		try {
			await appendUserText(root, "Chunk content ".repeat(45));
			await appendUserText(root, "Chunk content ".repeat(45));
			const lastEntry = await appendUserText(root, "Chunk content ".repeat(45));
			const task = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 20, reflectAfterTokens: 500_000 }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(task, BACKGROUND_CONTEXT);
			assert.ok(prompts.length >= 2, `expected the budget to split the backlog into chunks, got ${prompts.length}`);
			for (const prompt of prompts) {
				assert.ok(Buffer.byteLength(prompt, "utf8") <= budgetBytes, `prompt of ${Buffer.byteLength(prompt, "utf8")} bytes exceeds ${budgetBytes}`);
			}
			const ledger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(ledger?.observationCoverage, lastEntry, "every entry must be observed across the chunks");
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("trims reflector observations by relevance and dropper observations from the oldest to fit the prompt budget", async () => {
		const budgetBytes = 12_000;
		const budgeted = { ...TEST_MODEL, compat: { promptBudgetBytes: budgetBytes } } as unknown as Model<never>;
		let reflectorPrompt = "";
		let dropperPrompt = "";
		const { harness, root } = await openTestHarness({
			model: budgeted,
			settings: {
				...DEFAULTS,
				observeAfterTokens: 20,
				reflectAfterTokens: 20,
				observationsPoolMaxTokens: 100,
				observationsPoolTargetTokens: 50,
			},
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					const observations = Array.from({ length: 16 }, (_, i) => ({
						timestamp: "2026-12-30 14:30",
						content: `${i < 8 ? "LOWOBS" : "CRITOBS"}${i} ${"detail ".repeat(60)}`,
						relevance: i < 8 ? "low" : "critical",
						sourceEntryIds: [ids[0]!],
					}));
					return assistantReply(JSON.stringify({ observations }));
				}
				if (system.includes("reflection agent")) {
					reflectorPrompt = user;
					const ids = [...user.matchAll(/\[([a-f0-9]{12})\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							reflections: [{ content: "Durable fact.", supportingObservationIds: ids.slice(0, 2) }],
						}),
					);
				}
				if (system.includes("dropper agent")) {
					dropperPrompt = user;
					return assistantReply(JSON.stringify({ dropIds: [] }));
				}
				return assistantReply("{}");
			},
		});
		try {
			await appendUserText(root, "Chunk content ".repeat(60));
			const task = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 20, reflectAfterTokens: 20, observationsPoolMaxTokens: 100, observationsPoolTargetTokens: 50 }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(task, BACKGROUND_CONTEXT);
			assert.ok(reflectorPrompt !== "" && dropperPrompt !== "", "both prompts must have been sent");
			// REFLECTOR_SYSTEM is ~8.8 KB, DROPPER_SYSTEM ~5 KB; the wrapper adds a few bytes and the margin 256.
			assert.ok(Buffer.byteLength(reflectorPrompt, "utf8") + 9_200 <= budgetBytes);
			assert.ok(Buffer.byteLength(dropperPrompt, "utf8") + 5_400 <= budgetBytes);
			assert.match(reflectorPrompt, /observations omitted to fit the model's prompt budget/);
			assert.match(reflectorPrompt, /CRITOBS15/);
			assert.doesNotMatch(reflectorPrompt, /LOWOBS0/, "the reflector keeps the most relevant observations");
			assert.match(dropperPrompt, /observations omitted to fit the model's prompt budget/);
			assert.match(dropperPrompt, /LOWOBS0/, "the dropper keeps the oldest observations");
			assert.doesNotMatch(dropperPrompt, /CRITOBS15/, "the dropper must not keep only the newest");
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("truncates a single non-ASCII entry to the byte budget instead of overflowing it", async () => {
		const budgetBytes = 12_000;
		const budgeted = {
			...TEST_MODEL,
			compat: { promptBudgetBytes: budgetBytes },
		} as unknown as Model<never>;
		const prompts: string[] = [];
		const { harness, root } = await openTestHarness({
			model: budgeted,
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					prompts.push(`System:\n${system}\n\nUser:\n${user}`);
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: ids.map((id) => ({
								timestamp: "2026-12-30 14:30",
								content: "Observed truncated entry.",
								relevance: "medium",
								sourceEntryIds: [id],
							})),
						}),
					);
				}
				return assistantReply(JSON.stringify({ reflections: [], dropIds: [] }));
			},
		});
		try {
			const lastEntry = await appendUserText(root, "\u00e9".repeat(8_000));
			const task = await root.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ observeAfterTokens: 20, reflectAfterTokens: 500_000 }), {
						ownership: { kind: "conversation" },
						conversationId: root.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(task, BACKGROUND_CONTEXT);
			assert.equal(prompts.length, 1);
			assert.ok(
				Buffer.byteLength(prompts[0]!, "utf8") <= budgetBytes,
				`prompt of ${Buffer.byteLength(prompts[0]!, "utf8")} bytes exceeds ${budgetBytes}`,
			);
			assert.match(prompts[0]!, /truncated to fit the observer budget/);
			const ledger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(ledger?.observationCoverage, lastEntry);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("honors /compact instructions, skips subagents, falls back to session model, and retries transient errors", async () => {
		const reports: unknown[] = [];
		let defaultSummarizerCalls = 0;
		let transientAttempts = 0;
		const { harness, root } = await openTestHarness({
			withCompactionHook: true,
			reports,
			settings: { ...DEFAULTS, observeAfterTokens: 50, reflectAfterTokens: 500_000, model: "missing/nope" },
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					transientAttempts++;
					if (transientAttempts === 1) {
						return assistantReply("", { stopReason: "error", errorMessage: "429 rate limit exceeded" });
					}
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{ timestamp: "2026-12-30 14:40", content: "Observed via fallback model.", relevance: "high", sourceEntryIds: [ids[0]!] },
							],
						}),
					);
				}
				if (system.includes("reflection agent") || system.includes("drop")) {
					return assistantReply(JSON.stringify({ reflections: [], dropIds: [] }));
				}
				defaultSummarizerCalls++;
				return assistantReply(`DEFAULT WITH FOCUS: ${user.includes("focus on auth") ? "AUTH" : "NONE"}`);
			},
		});
		try {
			await appendUserText(root, "Auth design notes ".repeat(30));
			await appendAssistantText(root, "Auth reply ".repeat(30));

			// Missing configured model falls back to session model + transient 429 retries and succeeds.
			const t1 = await root.commit(
				(tx) =>
					tx.createTask(
						ConsolidateTask,
						defaultInput({ model: { provider: "missing", id: "nope" }, force: true }),
						{ ownership: { kind: "conversation" }, conversationId: root.id, background: true },
					),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);
			assert.equal(transientAttempts, 2, "transient 429 should retry and succeed");
			assert.ok(
				reports.some((entry) =>
					String((entry as { error?: unknown })?.error ?? entry).includes("falling back to test/test-model"),
				),
				"missing configured model should report fallback warning",
			);

			// /compact <instructions> must bypass ledger summary and invoke default summarizer with focus.
			await appendUserText(root, "Tail turn ".repeat(80));
			await appendAssistantText(root, "Tail reply ".repeat(80));
			const cid = await root.compact("focus on auth", BACKGROUND_CONTEXT);
			await harness.waitForTask(cid, BACKGROUND_CONTEXT);
			assert.equal(defaultSummarizerCalls, 1);
			const view = await root.context(BACKGROUND_CONTEXT);
			const summaryEntry = view.entries.find((e) => e.kind === "pi.compaction");
			assert.match(JSON.stringify(summaryEntry?.model), /DEFAULT WITH FOCUS: AUTH/);

			// Subagent (task-owned) conversation is detected and skipped by beforeCompact and buildMemoryStatus.
			const subConv = await root.commit(async (tx) => {
				const anchor = await tx.createTask(ConsolidateTask, defaultInput(), {
					ownership: { kind: "conversation" },
					conversationId: root.id,
					background: true,
				});
				return tx.createConversation({ ownership: { kind: "task", taskId: anchor } });
			}, BACKGROUND_CONTEXT);
			const subHandle = (await harness.conversation(subConv.id, BACKGROUND_CONTEXT))!;
			assert.equal(await isSubagentConversation(harness, subHandle.id, BACKGROUND_CONTEXT), true);
			assert.equal(await isSubagentConversation(harness, root.id, BACKGROUND_CONTEXT), false);

			const subStatus = await buildMemoryStatus(harness, subHandle, DEFAULTS, BACKGROUND_CONTEXT);
			assert.equal(subStatus.subagent, true);
			assert.equal(subStatus.observations.length, 0);

			await appendUserText(subHandle, "Subagent scratch work ".repeat(40));
			await appendAssistantText(subHandle, "Subagent answer ".repeat(40));
			await appendUserText(subHandle, "Subagent tail ".repeat(80));
			await appendAssistantText(subHandle, "Subagent tail reply ".repeat(80));
			const beforeSubCompacts = defaultSummarizerCalls;
			const subCompactId = await subHandle.compact(undefined, BACKGROUND_CONTEXT);
			await harness.waitForTask(subCompactId, BACKGROUND_CONTEXT);
			assert.equal(
				defaultSummarizerCalls,
				beforeSubCompacts + 1,
				"subagent compaction must skip observational memory and use default summarizer",
			);
			assert.equal(await readLedger(harness, subHandle.id, BACKGROUND_CONTEXT), undefined);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("preserves observer error across reflector success, ignores abort as error, and handles concurrent catch-up + deadline", async () => {
		const reports: unknown[] = [];
		const { harness, root, models } = await openTestHarness({
			reports,
			handler: (system, _user, options) => {
				if (system.includes("observation agent")) {
					if (options?.signal?.aborted) {
						return assistantReply("", { stopReason: "aborted" });
					}
					return assistantReply("", { stopReason: "aborted" });
				}
				return assistantReply(JSON.stringify({ reflections: [] }));
			},
		});
		try {
			const e1 = await appendUserText(root, "Entry one ".repeat(30));
			// Aborted model call inside catchUpObserver must NOT record a false error.
			const abortController = new AbortController();
			abortController.abort();
			const abortedCatchUp = await catchUpObserver({
				durable: harness,
				reader: root,
				models,
				agent: await root.agent(BACKGROUND_CONTEXT),
				conversationId: root.id,
				upToEntryId: e1,
				input: defaultInput(),
				signal: abortController.signal,
				retryDelaysMs: [],
				context: BACKGROUND_CONTEXT,
			});
			assert.equal(abortedCatchUp.ok, false);
			assert.equal((await readLedger(harness, root.id, BACKGROUND_CONTEXT))?.lastError ?? null, null);
			assert.equal(reports.length, 0);

			// Concurrent catch-up: if another writer already covered upToEntryId while catchUpObserver's call fails,
			// catchUpObserver re-reads coverage and returns ok=true with no stale catch_up error.
			const concurrentModels = {
				...models,
				completeSimple: async () => {
					await root.commit(async (tx) => {
						const draft = await tx.doc(LedgerDoc, root.id);
						draft.observationCoverage = e1;
					}, BACKGROUND_CONTEXT);
					return assistantReply("", { stopReason: "error", errorMessage: "stale failure" });
				},
			} as unknown as Models;
			const concurrentRes = await catchUpObserver({
				durable: harness,
				reader: root,
				models: concurrentModels,
				agent: await root.agent(BACKGROUND_CONTEXT),
				conversationId: root.id,
				upToEntryId: e1,
				input: defaultInput(),
				retryDelaysMs: [],
				context: BACKGROUND_CONTEXT,
			});
			assert.equal(concurrentRes.ok, true);
			assert.equal((await readLedger(harness, root.id, BACKGROUND_CONTEXT))?.lastError ?? null, null);

			// Catch-up deadline: slow call triggers timeout fallback cleanly.
			const e2 = await appendUserText(root, "Entry two ".repeat(30));
			const slowModels = {
				...models,
				completeSimple: async (_m: unknown, _c: unknown, opts?: { signal?: AbortSignal }) =>
					new Promise<AssistantMessage>((_resolve, reject) => {
						opts?.signal?.addEventListener("abort", () => reject(opts.signal?.reason ?? new Error("Aborted")), {
							once: true,
						});
					}),
			} as unknown as Models;
			const timedOut = await catchUpObserver({
				durable: harness,
				reader: root,
				models: slowModels,
				agent: await root.agent(BACKGROUND_CONTEXT),
				conversationId: root.id,
				upToEntryId: e2,
				input: defaultInput(),
				timeoutMs: 30,
				retryDelaysMs: [],
				context: BACKGROUND_CONTEXT,
			});
			assert.equal(timedOut.ok, false);
			assert.match((await readLedger(harness, root.id, BACKGROUND_CONTEXT))?.lastError?.message ?? "", /timed out/);
			const timedOutLedger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.equal(timedOutLedger?.observerFailure?.lastStopReason, "timeout");
			assert.ok(
				(timedOutLedger?.observerFailure?.nextChunkMaxTokens ?? OBSERVER_CHUNK_MAX_TOKENS) <=
					Math.floor(OBSERVER_CHUNK_MAX_TOKENS / 2),
				"a catch-up timeout must shrink the next observer chunk",
			);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("preserves observer error across reflector success, deduplicates reflections/dropIds, and caps/orders recall", async () => {
		let observerShouldFail = false;
		const { harness, root } = await openTestHarness({
			handler: (system, user) => {
				if (system.includes("observation agent")) {
					if (observerShouldFail) {
						return assistantReply("", { stopReason: "error", errorMessage: "observer hard failure" });
					}
					const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							observations: [
								{ timestamp: "2026-12-30 15:01", content: `Obs one ${"a".repeat(120)}`, relevance: "medium", sourceEntryIds: [ids[0]!] },
								{ timestamp: "2026-12-30 15:02", content: `Obs two ${"b".repeat(120)}`, relevance: "medium", sourceEntryIds: [ids[0]!] },
								{ timestamp: "2026-12-30 15:03", content: `Obs three ${"c".repeat(120)}`, relevance: "medium", sourceEntryIds: [ids[0]!] },
							],
						}),
					);
				}
				if (system.includes("reflection agent")) {
					const obsIds = [...user.matchAll(/\[([a-f0-9]{12})\]/g)].map((m) => m[1]!);
					return assistantReply(
						JSON.stringify({
							reflections: [
								{ content: "Duplicate reflection.", supportingObservationIds: [obsIds[0]!] },
								{ content: "Duplicate reflection.", supportingObservationIds: [obsIds[0]!] },
							],
						}),
					);
				}
				if (system.includes("drop")) {
					const activeSection = user.split("## Active observations")[1] ?? "";
					const obsIds = [...activeSection.matchAll(/\[([a-f0-9]{12})\]/g)].map((m) => m[1]!);
					// Duplicate drop id must not consume the quota slot for obsIds[1].
					return assistantReply(JSON.stringify({ dropIds: [obsIds[0]!, obsIds[0]!, obsIds[1]!] }));
				}
				return assistantReply("{}");
			},
		});
		try {
			await appendUserText(root, `Huge entry ${"H".repeat(9_000)}`);
			const t1 = await root.commit(
				(tx) =>
					tx.createTask(
						ConsolidateTask,
						defaultInput({
							observeAfterTokens: 20,
							reflectAfterTokens: 500_000,
							observationsPoolMaxTokens: 30,
							observationsPoolTargetTokens: 10,
						}),
						{ ownership: { kind: "conversation" }, conversationId: root.id, background: true },
					),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t1, BACKGROUND_CONTEXT);

			// Add new unobserved turn whose observer fails, while reflector + dropper run on earlier observed content and succeed.
			observerShouldFail = true;
			await appendUserText(root, "Second turn ".repeat(30));
			const t2 = await root.commit(
				(tx) =>
					tx.createTask(
						ConsolidateTask,
						defaultInput({
							observeAfterTokens: 20,
							reflectAfterTokens: 20,
							observationsPoolMaxTokens: 30,
							observationsPoolTargetTokens: 10,
						}),
						{ ownership: { kind: "conversation" }, conversationId: root.id, background: true },
					),
				BACKGROUND_CONTEXT,
			);
			await harness.waitForTask(t2, BACKGROUND_CONTEXT);

			const ledger = await readLedger(harness, root.id, BACKGROUND_CONTEXT);
			assert.ok(ledger !== undefined);
			assert.equal(ledger.reflections.length, 1, "duplicate reflections inside one reply must be deduplicated");
			assert.equal(ledger.droppedObservationIds.length, 2, "duplicate dropIds must not consume drop quota");
			assert.equal(
				ledger.lastError?.phase,
				"observer",
				"reflector and dropper succeeding must preserve active observer error",
			);

			// recall_observations lists newest observations first and caps huge source entries per entry.
			const recallTool = createRecallTool();
			const fakeApi = {
				conversationId: root.id,
				snapshot: harness.snapshot.bind(harness),
				commit: root.commit.bind(root),
			};
			const listRes = await recallTool.execute({}, fakeApi as never, BACKGROUND_CONTEXT);
			const listText = (listRes.output ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n");
			assert.ok(
				listText.indexOf("Obs three") < listText.indexOf("Obs one"),
				"recall list should present newest observations first",
			);

			const byIdRes = await recallTool.execute(
				{ query: ledger.observations[0]!.id },
				fakeApi as never,
				BACKGROUND_CONTEXT,
			);
			const byIdText = (byIdRes.output ?? []).map((p) => (p.type === "text" ? p.text : "")).join("\n");
			assert.match(byIdText, /… \[truncated\]/, "oversized raw source entry should be capped per entry");

			// buildMemoryStatus with includeEntries=false returns compact recent slices.
			const overviewStatus = await buildMemoryStatus(harness, root, DEFAULTS, BACKGROUND_CONTEXT, {
				includeEntries: false,
			});
			assert.equal(overviewStatus.errors.length, 1);
			assert.equal(overviewStatus.errors[0]?.phase, "observer");
			assert.equal(overviewStatus.observations.every((o) => !o.dropped), true);
		} finally {
			await harness.close(BACKGROUND_CONTEXT);
		}
	});

	it("persists ledger state across Harness close and reopen on SQLite StoreStorage", async () => {
		const dir = mkdtempSync(join(tmpdir(), "om-sqlite-"));
		const dbPath = join(dir, "durable.sqlite");
		try {
			const db1 = await openNodeSqliteDatabase(dbPath);
			const store1 = await openStore(sqliteBackend(db1), BACKGROUND_CONTEXT);
			const storage1 = await StoreStorage.open(store1, "durable", BACKGROUND_CONTEXT);
			const { harness: h1, root: r1 } = await openTestHarness({
				storage: storage1,
				handler: (system, user) => {
					if (system.includes("observation agent")) {
						const ids = [...user.matchAll(/\[Source entry id: (\d+)\]/g)].map((m) => m[1]!);
						return assistantReply(
							JSON.stringify({
								observations: [
									{ timestamp: "2026-12-30 15:00", content: "Persisted across restart.", relevance: "critical", sourceEntryIds: [ids[0]!] },
								],
							}),
						);
					}
					return assistantReply(JSON.stringify({ reflections: [] }));
				},
			});
			const e1 = await appendUserText(r1, "Durable SQLite persistence test ".repeat(20));
			const tid = await r1.commit(
				(tx) =>
					tx.createTask(ConsolidateTask, defaultInput({ force: true, reflectAfterTokens: 500_000 }), {
						ownership: { kind: "conversation" },
						conversationId: r1.id,
						background: true,
					}),
				BACKGROUND_CONTEXT,
			);
			await h1.waitForTask(tid, BACKGROUND_CONTEXT);
			await h1.close(BACKGROUND_CONTEXT);
			await store1.close(BACKGROUND_CONTEXT);
			db1.close();

			// Reopen from disk and verify ledger survived intact.
			const db2 = await openNodeSqliteDatabase(dbPath);
			const store2 = await openStore(sqliteBackend(db2), BACKGROUND_CONTEXT);
			const storage2 = await StoreStorage.open(store2, "durable", BACKGROUND_CONTEXT);
			const { harness: h2, root: r2 } = await openTestHarness({
				storage: storage2,
				handler: () => assistantReply("{}"),
			});
			const restored = await readLedger(h2, r2.id, BACKGROUND_CONTEXT);
			assert.equal(restored?.observationCoverage, e1);
			assert.equal(restored?.observations[0]?.content, "Persisted across restart.");
			await h2.close(BACKGROUND_CONTEXT);
			await store2.close(BACKGROUND_CONTEXT);
			db2.close();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
