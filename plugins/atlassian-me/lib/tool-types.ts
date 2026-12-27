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

/** One tool registration as the ported extension register functions pass it. */
export type ExtensionTool = {
  readonly name: string;
  readonly label?: string;
  readonly description: string;
  readonly promptSnippet?: string;
  readonly promptGuidelines?: readonly string[];
  readonly parameters?: unknown;
  // biome-ignore lint/suspicious/noExplicitAny: params are typed by the tool's TypeBox schema at runtime.
  execute(toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: unknown, ctx?: any): Promise<AgentToolResult<any>>;
};

/** One slash-command registration as the ported register functions pass it. */
export type ExtensionCommand = {
  readonly description?: string;
  readonly handler: (args: string, ctx: { isIdle?: () => boolean }) => unknown;
};

/** The slice of the pi extension API the ported tool registration functions use. */
export type ExtensionAPI = {
  registerTool(tool: ExtensionTool): void;
  registerCommand?(name: string, command: ExtensionCommand): void;
  sendUserMessage?(message: string, options?: { deliverAs?: string }): void;
};
