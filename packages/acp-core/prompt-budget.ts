// The prompt byte budgets an ACP provider declares: the flat default for live prompts and the window-sized budget for
// compaction prompts. This entry has no runtime imports, so both the server and the worker facets can use it.

/** Room a compaction prompt leaves in the model's context window for the summary it asks for. */
export const COMPACTION_OUTPUT_RESERVE_TOKENS = 16_384;
/** Room left for the summarization system prompt, instructions and estimation error. */
export const COMPACTION_PROMPT_RESERVE_TOKENS = 16_384;

/**
 * A byte budget for a compaction prompt sized from the model's context window: `bytesPerToken` is the conservative
 * bytes-per-token the adapter probed for its CLI (smaller is safer), and `maxBytes` caps it at the largest prompt the
 * adapter actually proved its CLI accepts (a model with a larger window must not assume more). Undefined when the
 * window is too small to hold a prompt and its summary.
 */
export function windowPromptBudgetBytes(
	contextWindow: number,
	bytesPerToken: number,
	maxBytes?: number,
): number | undefined {
	if (!Number.isFinite(contextWindow) || contextWindow <= 0) return undefined;
	if (!Number.isFinite(bytesPerToken) || bytesPerToken <= 0) return undefined;
	const usable = contextWindow - COMPACTION_OUTPUT_RESERVE_TOKENS - COMPACTION_PROMPT_RESERVE_TOKENS;
	if (usable <= 0) return undefined;
	const budget = Math.floor(usable * bytesPerToken);
	return maxBytes !== undefined && Number.isFinite(maxBytes) && maxBytes > 0 ? Math.min(budget, Math.floor(maxBytes)) : budget;
}
