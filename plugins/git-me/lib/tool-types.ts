// Structural types matching the tool definitions ported from the pi extension: they return pi's
// `{ content, details }` result, which `roamTool` adapts to a Pi Roam tool result.

export type AgentToolResult<D = unknown> = {
	readonly content: { readonly type: "text"; readonly text: string }[];
	readonly details?: D;
};

export type ToolDefinition<P = unknown, D = unknown> = {
	readonly name: string;
	readonly label: string;
	readonly description: string;
	readonly parameters: P;
	// biome-ignore lint/suspicious/noExplicitAny: params are typed by the tool's TypeBox schema at runtime.
	execute(toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: unknown, ctx?: any): Promise<AgentToolResult<D>>;
};

/** Pi's tool-call event type guard, ported: whether `event` is a call of the tool named `name`. */
export function isToolCallEventType(name: string, event: unknown): boolean {
	return typeof event === "object" && event !== null && (event as { toolName?: unknown }).toolName === name;
}
