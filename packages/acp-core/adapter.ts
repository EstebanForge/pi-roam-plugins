// What differs between ACP model providers. The core owns the ACP client, the loopback MCP bridge, the text-only and
// bridged streams, tool parking and steering, the empty-answer continuation, the transient startup retry, usage and
// session lifecycle; a provider supplies only this adapter.

import type {
	Api,
	AssistantMessageEventStream,
	Model,
	SimpleStreamOptions,
	TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type AcpClientInfo,
	type AcpMcpServer,
	AcpQuotaError,
	type AcpRateLimitInfo,
	type AcpSpawnSpec,
} from "./client.ts";

export type { AcpSpawnSpec } from "./client.ts";

/** The answer to an ACP permission request: allow a selected option, or cancel. */
export type AcpPermissionOutcome = { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } };

/** One select config option and the value to set on it. */
export interface AcpConfigChoice {
	readonly id: string;
	readonly value: string;
}

export interface AcpStreamOptions<D = unknown> extends SimpleStreamOptions {
	/** The provider's discovered model row (from the plugin's model catalog). */
	discovered?: D;
	env?: Record<string, string>;
	cwd?: string;
	/**
	 * The worker's own directory, where an ACP session is remembered between turns so a restarted worker can resume it
	 * instead of starting anew with the whole transcript. Without one, sessions live only in this process.
	 */
	stateDir?: string;
	/** MCP servers for the text-only path; the bridged path adds the loopback bridge itself. */
	mcpServers?: () => AcpMcpServer[];
}

/** A provider's transient startup error (for example a model catalog that is not loaded yet), retried on a fresh session. */
export interface AcpTransientPolicy {
	/** Whether the streamed text is the transient error. */
	detect(text: string): boolean;
	/** How many fresh-session retries after the first attempt. */
	maxRetries: number;
	pauseMs: number;
	/** The message reported when the retries are exhausted. */
	errorText: string;
}

/** How a prompt that ended with only thoughts and no reply is continued. */
export interface AcpEmptyAnswerPolicy {
	/** How many corrective prompts after the first attempt. */
	maxRetries: number;
	/** The corrective prompt; `refusedNative` when the prompt tried a disabled native tool. */
	nudge(refusedNative: boolean): string;
	/** The message reported when the retries are exhausted. */
	errorText: string;
}

/** A provider's deltas from the shared ACP behaviour. */
export interface AcpAdapter<D = unknown> {
	/** The provider's name ("Claude", "Antigravity"), for messages. */
	readonly name: string;
	/** ACP `clientInfo` sent on initialize. */
	readonly clientInfo?: AcpClientInfo;
	/** Resolves how to run the CLI (command, args and the complete environment); throws a readable Error when missing. */
	spawn(env: Record<string, string>): AcpSpawnSpec;
	/** `_meta` for session/new (Claude disables built-in tools and user/project/local settings there). */
	newSessionMeta?(): unknown;
	/** Told to the agent when tools are bridged: use the MCP tools, not its native ones. */
	readonly toolsNote: string;
	/** UTF-8 byte cap for a flattened fresh-session prompt (see `PROMPT_BUDGET_BYTES`). */
	readonly promptBudgetBytes?: number;
	/**
	 * Byte budget for a compaction prompt (`<conversation>…</conversation>`), when the CLI accepts prompts up to the
	 * model's context window (probed: Claude and Codex do). Absent: `promptBudgetBytes` applies, as for a CLI with a
	 * hard prompt-size cut (agy's 192,000 bytes).
	 */
	compactionPromptBudget?(model: Model<Api>): number | undefined;
	/** Whether an ACP permission request is for the MCP bridge tool (the only tool allowed through). */
	isBridgeTool(name: string): boolean;
	/** The permission outcome to answer a request with. */
	permissionOutcome(params: unknown): AcpPermissionOutcome;
	/** The model select option for a model (`undefined`: none to set). */
	modelOption(model: Model<Api>, options: AcpStreamOptions<D>): AcpConfigChoice | undefined;
	/** The effort or thought select option for the reasoning level (`undefined`: none to set). */
	effortOption(options: AcpStreamOptions<D>): AcpConfigChoice | undefined;
	/** Optional transient startup-error policy. */
	readonly transient?: AcpTransientPolicy;
	/** Empty-answer continuation policy. */
	readonly emptyAnswer: AcpEmptyAnswerPolicy;
	/** What to tell the person when a plan's limit is reached; the core's own words when absent. */
	rateLimitText?(info: AcpRateLimitInfo): string | undefined;
}

/** What a person reads when a provider reached a limit; `undefined` for any other error. */
export function quotaMessage(adapter: Pick<AcpAdapter, "name" | "rateLimitText">, error: unknown): string | undefined {
	if (!(error instanceof AcpQuotaError)) return undefined;
	const own = adapter.rateLimitText?.(error.info);
	if (own !== undefined) return own;
	const ends = error.info.resetsAt === undefined ? "" : ` It resets at ${error.info.resetsAt}.`;
	return `${adapter.name} limit reached.${ends}`;
}

/** One provider's streams over the ACP core. */
export interface AcpProvider<D = unknown> {
	/** The provider's stream: bridged when tools are declared and a session id exists, else text-only. */
	stream(model: Model<Api>, context: TranscriptContext, options?: AcpStreamOptions<D>): AssistantMessageEventStream;
}

/** The tool name of an ACP permission request (`""` when it names none). */
export function permissionToolName(params: unknown): string {
	const p = params as { toolCall?: { name?: unknown } } | null;
	return typeof p?.toolCall?.name === "string" ? p.toolCall.name : "";
}

/** Whether a permission answer allows the request (a selected option whose kind starts with `allow`). */
export function permissionAllowed(params: unknown, outcome: AcpPermissionOutcome): boolean {
	if (outcome.outcome.outcome !== "selected") return false;
	const selected = outcome.outcome.optionId;
	const p = params as { options?: unknown } | null;
	if (!Array.isArray(p?.options)) return false;
	for (const option of p.options) {
		const o = option as { optionId?: unknown; kind?: unknown } | null;
		if (typeof o?.optionId === "string" && o.optionId === selected)
			return typeof o.kind === "string" && o.kind.startsWith("allow");
	}
	return false;
}

/** Whether `params` offers a permission option whose kind starts with `prefix` (an allow, a reject). */
export function permissionOption(
	params: unknown,
	test: (kind: string) => boolean,
): { optionId: string; kind: string } | undefined {
	const p = params as { options?: unknown } | null;
	if (!Array.isArray(p?.options)) return undefined;
	for (const option of p.options) {
		const o = option as { optionId?: unknown; kind?: unknown } | null;
		if (typeof o?.optionId === "string" && typeof o?.kind === "string" && test(o.kind))
			return { optionId: o.optionId, kind: o.kind };
	}
	return undefined;
}

/** The shared permission policy: allow the bridge tool, pick a reject option for any other tool, else cancel. */
export function bridgePermissionOutcome(params: unknown, isBridge: (name: string) => boolean): AcpPermissionOutcome {
	const allow = permissionOption(params, (kind) => kind.startsWith("allow"));
	if (isBridge(permissionToolName(params)) && allow !== undefined) {
		return { outcome: { outcome: "selected", optionId: allow.optionId } };
	}
	const reject =
		permissionOption(params, (kind) => kind === "reject_once") ??
		permissionOption(params, (kind) => kind.startsWith("reject")) ??
		permissionOption(params, (kind) => kind.startsWith("deny"));
	if (reject !== undefined) return { outcome: { outcome: "selected", optionId: reject.optionId } };
	return { outcome: { outcome: "cancelled" } };
}
