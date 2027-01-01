// The ACP core module: one interface for the ACP model providers. `createAcpProvider(adapter)` gives a provider whose
// stream owns the ACP client, the loopback MCP tool bridge, the text-only and bridged streams, tool parking and
// steering, the empty-answer continuation, the transient startup retry, usage and session lifecycle. A plugin supplies
// only its adapter. The other exports are the pieces a plugin's discovery and tests cross the same seam with.

export {
	type AcpAdapter,
	type AcpConfigChoice,
	type AcpEmptyAnswerPolicy,
	type AcpPermissionOutcome,
	type AcpProvider,
	type AcpStreamOptions,
	type AcpTransientPolicy,
	bridgePermissionOutcome,
	permissionAllowed,
	permissionOption,
	permissionToolName,
	quotaMessage,
} from "./adapter.ts";
export { closeSession, streamAcpBridged } from "./bridged-stream.ts";
export {
	AcpClient,
	type AcpClientInfo,
	type AcpClientOptions,
	type AcpConfigOption,
	type AcpImageBlock,
	type AcpMcpServer,
	type AcpNewSessionResult,
	type AcpPermissionOption,
	type AcpPromptBlock,
	type AcpPromptResult,
	AcpQuotaError,
	type AcpRateLimitInfo,
	type AcpSpawnSpec,
	parseConfigOptions,
} from "./client.ts";
export { type AcpPromptUsage, extractPromptUsage, type MappedUpdate, mapUpdate } from "./events.ts";
export { isKnownNoiseLine, stripGluedNoise } from "./frame-guard.ts";
export {
	clipToBytes,
	type CompactionFoldPlan,
	type CompactionParts,
	FOLD_SUMMARY_PREFIX,
	FOLD_SUMMARY_SUFFIX,
	type FoldStep,
	flattenedPrompt,
	foldStep,
	foldUserText,
	parseCompactionPrompt,
	planCompactionFold,
	splitByBudget,
} from "./compaction-fold.ts";
export {
	COMPACTION_OUTPUT_RESERVE_TOKENS,
	COMPACTION_PROMPT_RESERVE_TOKENS,
	windowPromptBudgetBytes,
} from "./prompt-budget.ts";
export { JsonRpcSession } from "./jsonrpc.ts";
export { applyModelOptions, supportsChoice } from "./options.ts";
export { killProcessTree, spawnDetached } from "./process-tree.ts";
export {
	applySessionOptions,
	buildPromptText,
	buildPromptTextDetailed,
	type BuiltPrompt,
	byteLength,
	CURRENT_TOOL_RESULT_CAP_BYTES,
	clipPromptText,
	currentInputText,
	currentSystemPromptText,
	emptyUsage,
	HISTORY_MESSAGE_CAP_BYTES,
	lastUserText,
	mapStopReason,
	PROMPT_BUDGET_BYTES,
	prefixByBytes,
	type PromptBudgetOptions,
	supportsConfigOption,
	TOOL_RESULT_CAP_BYTES,
	userTextSince,
} from "./prompt-text.ts";
export { redactText } from "./redact.ts";
export { createAcpProvider, streamAcpText } from "./stream.ts";
export { type EstimatedUsage, estimateTokens, synthesizeUsage } from "./usage-estimate.ts";
