// The shared approval gate for Pi Roam plugins that gate writes on a person's approval: one deep module over the
// native approval request (memo, argument-change refusal, external state fingerprint, edited-draft mapping, raise,
// park and resume, refusal wording), with a small policy seam per plugin.

export {
	type ApprovalGatePolicy,
	type ApprovalQuestion,
	approvalGate,
	approved,
	decisionOf,
} from "./gate.ts";
export {
	type CodeBlock,
	type DetailRow,
	isDestructiveTool,
	type ParsedSummary,
	parseApprovalSummary,
} from "./details.ts";
export {
	type ApprovalAnswer,
	type ApprovalInput,
	ApprovalAnswerSchema,
	ApprovalInputSchema,
	MAX_SUMMARY_CHARS,
} from "./schema.ts";
export {
	type ApprovalResultDetails,
	parseApprovalResult,
	type ParsedApprovalResult,
} from "./result-info.ts";
