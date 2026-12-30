// The session core module: the session's folder on the server machine, and the bridge from a ported extension
// tool definition to a Pi Roam direct tool. Both are the same seam every tool plugin crosses: which machine the
// session works on, where its folder is, and how a tool's result reaches the harness.

import type { Context } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";

type ConversationId = Parameters<typeof conversationKey>[0];

/** The result a ported extension tool answers: text blocks and optional details. */
export type AgentToolResult<D = unknown> = {
	readonly content: { readonly type: "text"; readonly text: string }[];
	readonly details?: D;
};

/** One ported extension tool: the structural shape the plugin tools were written against. */
export type ToolDefinition<P = unknown, D = unknown> = {
	readonly name: string;
	readonly label: string;
	readonly description: string;
	readonly parameters: P;
	// biome-ignore lint/suspicious/noExplicitAny: params are typed by the tool's TypeBox schema at runtime.
	execute(toolCallId: string, params: any, signal?: AbortSignal, onUpdate?: unknown, ctx?: any): Promise<AgentToolResult<D>>;
};

/** Whether `event` is a call of the tool named `name` (pi's tool-call event guard, ported). */
export function isToolCallEventType(name: string, event: unknown): boolean {
	return typeof event === "object" && event !== null && (event as { toolName?: unknown }).toolName === name;
}

/** Why the session's folder could not be used on the server machine. */
export type SessionFolderFailureKind = "no-harness" | "no-location" | "machine-unavailable" | "remote" | "error";

/** Where the session works on the server machine: its folder and environment, or why it cannot be used here. */
export type SessionFolder =
	| { readonly ok: true; readonly cwd: string; readonly env: NonNullable<Awaited<ReturnType<OpenHarness["env"]>>> }
	| {
			readonly ok: false;
			readonly kind: SessionFolderFailureKind;
			readonly reason: string;
			readonly remote: boolean;
	  };

/**
 * Resolves the session's working folder on the machine Pi Roam's server runs on. A session working on another
 * machine answers `remote: true`; a missing harness, location or environment answers its own reason. Never throws.
 */
export async function sessionFolder(
	harness: { readonly value: OpenHarness | undefined } | undefined,
	conversationId: ConversationId,
	context: Context,
): Promise<SessionFolder> {
	try {
		const open = harness?.value;
		if (open === undefined) return { ok: false, kind: "no-harness", reason: "no session machine is open yet", remote: false };
		const location = await open.location(conversationKey(conversationId), context);
		if (location === undefined) return { ok: false, kind: "no-location", reason: "this session works on no machine", remote: false };
		const env = await open.env(location, context);
		if (env === undefined) {
			return { ok: false, kind: "machine-unavailable", reason: "this session's machine is not available", remote: false };
		}
		const local = new NodeExecutionEnv({ cwd: "/" });
		if (env.id !== local.id) {
			return { ok: false, kind: "remote", reason: `this session works on another machine (${location.folder})`, remote: true };
		}
		return { ok: true, cwd: env.cwd, env };
	} catch (error) {
		return {
			ok: false,
			kind: "error",
			reason: error instanceof Error ? error.message : String(error),
			remote: false,
		};
	}
}

/** The API a tool call carries, as the bridge reads it. */
export type RoamToolApi = {
	readonly conversationId: ConversationId;
	readonly env?: { readonly cwd?: string };
};

/** What a tool call needs before it runs: extra execute context, or a refusal text shown to the agent. */
export type RoamToolPreparation =
	| { readonly ctx?: Record<string, unknown> }
	| { readonly error: string };

/** What a successful tool result becomes: the harness output and optional details. */
export type RoamToolResult = { readonly output: unknown; readonly details?: unknown };

/** The per-plugin policy the tool bridge needs. */
export interface RoamToolOptions {
	/** Prepares the execute context (the session folder, path confinement) or refuses the call before it runs. */
	prepare?(def: ToolDefinition, args: Record<string, unknown>, api: RoamToolApi, context: Context): Promise<RoamToolPreparation> | RoamToolPreparation;
	/** Maps a successful result (a write's result card, an appended link). Omitted: the definition's content and details. */
	result?(def: ToolDefinition, args: Record<string, unknown>, result: AgentToolResult): RoamToolResult;
}

/** One ported extension tool as a Pi Roam direct tool: the model calls it by name. */
export function roamTools(defs: readonly ToolDefinition[], options: RoamToolOptions = {}) {
	return defs.map((def) =>
		defineTool({
			name: def.name,
			direct: true,
			description: def.description,
			parameters: def.parameters as Record<string, unknown>,
			execute: async (args, api, context) => {
				const prepared = options.prepare === undefined ? {} : await options.prepare(def, args as Record<string, unknown>, api as RoamToolApi, context);
				if ("error" in prepared) return { output: [{ type: "text" as const, text: prepared.error }] };
				const result = await def.execute("", args, context.abortSignal, undefined, prepared.ctx);
				if (options.result !== undefined) return options.result(def, args as Record<string, unknown>, result) as never;
				return {
					output: result.content,
					...(result.details === undefined ? {} : { details: result.details as never }),
				};
			},
		}),
	);
}
