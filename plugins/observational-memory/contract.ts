import {
	admin,
	arr,
	bool,
	EpochMs,
	editor,
	int,
	method,
	nullable,
	obj,
	oneOf,
	opt,
	Session,
	SessionId,
	type Static,
	str,
	unknown,
	viewer,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { observationalPlugin } from "./plugin.ts";

export const SETTINGS_FIELDS = {
	observeAfterTokens: int({ min: 1_000, max: 1_000_000 }),
	reflectAfterTokens: int({ min: 1_000, max: 1_000_000 }),
	observationsPoolMaxTokens: int({ min: 1_000, max: 500_000 }),
	observationsPoolTargetTokens: int({ min: 500, max: 500_000 }),
	agentMaxTokens: int({ min: 1_000, max: 128_000 }),
	passive: bool(),
	model: str({ max: 300 }),
};

/** The observational memory settings, as one value. */
export const ObservationalSettings = obj(SETTINGS_FIELDS);
export type ObservationalSettings = {
	observeAfterTokens: number;
	reflectAfterTokens: number;
	observationsPoolMaxTokens: number;
	observationsPoolTargetTokens: number;
	agentMaxTokens: number;
	passive: boolean;
	model: string;
};

/** Some settings: those left out stay as they are (or start at their default, at a make). */
export const SomeSettings = obj({
	observeAfterTokens: opt(int({ min: 1_000, max: 1_000_000 })),
	reflectAfterTokens: opt(int({ min: 1_000, max: 1_000_000 })),
	observationsPoolMaxTokens: opt(int({ min: 1_000, max: 500_000 })),
	observationsPoolTargetTokens: opt(int({ min: 500, max: 500_000 })),
	agentMaxTokens: opt(int({ min: 1_000, max: 128_000 })),
	passive: opt(bool()),
	model: opt(str({ max: 300 })),
});
export type SomeSettings = {
	observeAfterTokens?: number;
	reflectAfterTokens?: number;
	observationsPoolMaxTokens?: number;
	observationsPoolTargetTokens?: number;
	agentMaxTokens?: number;
	passive?: boolean;
	model?: string;
};

/**
 * Observational memory settings: the tokens that trigger the observer and the reflector, the observation pool cap and
 * target, the memory agents' output budget, `passive`, and the memory agents' model (`provider/id`; empty: the
 * session's). Read gives them; Edit changes them (`set`), a person's at Editor, the agents' only at Admin. Seeded in
 * Pi; a nearer one replaces it for its subtree (`override`).
 */
export const ObservationalSettingsKind = observationalPlugin.thing("settings", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: SETTINGS_FIELDS,
	methods: {
		/** Sets the settings given; the others stay. */
		set: method(SomeSettings),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			gives: [
				"observeAfterTokens",
				"reflectAfterTokens",
				"observationsPoolMaxTokens",
				"observationsPoolTargetTokens",
				"agentMaxTokens",
				"passive",
				"model",
			],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("edit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: SomeSettings,
	seed: { name: "Observational memory", input: {} },
});

export const MemoryObservationSchema = obj({
	id: str(),
	content: str(),
	timestamp: str(),
	relevance: oneOf("low", "medium", "high", "critical"),
	sourceEntryIds: arr(str()),
	tokenCount: int(),
	dropped: bool(),
});
export type MemoryObservation = Static<typeof MemoryObservationSchema>;

export const MemoryReflectionSchema = obj({
	id: str(),
	content: str(),
	supportingObservationIds: arr(str()),
	tokenCount: int(),
});
export type MemoryReflection = Static<typeof MemoryReflectionSchema>;

export const MemoryErrorSchema = obj({
	phase: oneOf("observer", "reflector", "dropper", "catch_up"),
	message: str(),
	at: EpochMs,
});
export type MemoryError = Static<typeof MemoryErrorSchema>;

export const ConsolidateReasonSchema = oneOf(
	"started",
	"passive",
	"subagent",
	"already_running",
	"nothing_pending",
	"not_ready",
	"closing",
);
export type ConsolidateReason = Static<typeof ConsolidateReasonSchema>;

export const ConsolidateResultSchema = obj({
	started: bool(),
	reason: ConsolidateReasonSchema,
});
export type ConsolidateResult = Static<typeof ConsolidateResultSchema>;

export const MemoryStatusSchema = obj({
	passive: bool(),
	subagent: bool(),
	model: str(),
	consolidating: bool(),
	observationCoverage: int(),
	reflectionCoverage: int(),
	pendingObserveTokens: int(),
	pendingReflectTokens: int(),
	observeAfterTokens: int(),
	reflectAfterTokens: int(),
	activeObservationCount: int(),
	droppedObservationCount: int(),
	activePoolTokens: int(),
	observationsPoolMaxTokens: int(),
	observationsPoolTargetTokens: int(),
	reflectionCount: int(),
	reflectionTokens: int(),
	lastUpdatedAt: nullable(EpochMs),
	lastError: nullable(MemoryErrorSchema),
	errors: arr(MemoryErrorSchema),
	observations: arr(MemoryObservationSchema),
	reflections: arr(MemoryReflectionSchema),
	observationsTruncated: bool(),
	reflectionsTruncated: bool(),
});
export type MemoryStatus = Static<typeof MemoryStatusSchema>;

/**
 * Worker-hosted observational memory inspection and manual consolidation trigger for a session's Status pane.
 * Admitted from the session's access ticks: `read` reads live status; `send` may also trigger consolidation.
 */
export const ObservationalMemory = observationalPlugin.remote("status", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		/** Live task graph of the session, followed while the Status pane is open to refresh on run/task changes. */
		tasks: whileFollowed(unknown()),
		/** Bumped whenever the session's Observational Memory settings are applied or updated. */
		settingsRevision: int(),
	},
	methods: {
		/** Current observational memory status and ledger entries for one conversation. */
		status: method(obj({ conversation: ConversationKey, includeEntries: opt(bool()) }), MemoryStatusSchema),
		/** Triggers a non-blocking forced background consolidation task for one conversation (single-flight). */
		consolidate: method(obj({ conversation: ConversationKey }), ConsolidateResultSchema),
	},
	ticks: {
		read: { gives: ["tasks", "settingsRevision", "status"] },
		send: { gives: ["consolidate"] },
	},
});
