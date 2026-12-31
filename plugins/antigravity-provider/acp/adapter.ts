// The Antigravity provider's adapter over the shared ACP core: how to launch `agy acp`, its model and thought-level
// options, its permission policy, its transient model-catalog retry and its empty-answer continuation.

import {
	type AcpAdapter,
	type AcpPermissionOutcome,
	bridgePermissionOutcome,
} from "@estebanforge/pi-roam-acp-core/adapter";
import { agyEnv, resolveAgyBinaryWithReason } from "./cli.ts";
import { type DiscoveredAgyModel, toAgyEffort } from "./models.ts";

/** Whether an agy permission request is for the Pi Roam MCP bridge tool (the only tool allowed through). */
export function isBridgeTool(name: string): boolean {
	return name === "call_mcp_tool" || name.startsWith("mcp__pi_roam__") || name.endsWith("__call_mcp_tool");
}

/**
 * Only agy's MCP bridge tool (`call_mcp_tool`) is allowed; every native tool is refused. A refused native call picks
 * the reject option when agy offers one: ACP "cancelled" cancels agy's whole cascade and ends the turn with only the
 * model's thoughts and no answer, while a rejected call reaches the model as a denied tool result and it continues.
 */
export function permissionOutcome(params: unknown): AcpPermissionOutcome {
	return bridgePermissionOutcome(params, isBridgeTool);
}

/** Told to agy when tools are bridged: use the MCP tools, not its native ones. */
const TOOLS_NOTE =
	"\n\nTools: use only the MCP tools listed by the pi_roam server (your native file and shell tools are disabled; calls to them are refused). Call the tools you need, wait for their results, then continue.";

/** The Antigravity provider's adapter over the shared ACP core. */
export const agyAdapter: AcpAdapter<DiscoveredAgyModel> = {
	name: "Antigravity",
	clientInfo: { name: "estebanforge.antigravityprovider", version: "0.1.0" },
	spawn(env) {
		const resolved = resolveAgyBinaryWithReason(env);
		if (!resolved.command) throw new Error(resolved.error ?? "Antigravity CLI (agy) was not found on PATH.");
		return { command: resolved.command, args: ["acp"], env: agyEnv(env) };
	},
	toolsNote: TOOLS_NOTE,
	// agy silently cuts prompts above 192,000 UTF-8 bytes from the tail; keep a margin.
	promptBudgetBytes: 160_000,
	isBridgeTool,
	permissionOutcome,
	modelOption: (model) => ({ id: "model", value: model.id }),
	effortOption: (options) => {
		const effort = toAgyEffort(
			options.reasoning,
			options.discovered?.efforts ?? [],
			options.discovered?.defaultEffort,
		);
		return effort === undefined ? undefined : { id: "thought_level", value: effort };
	},
	// agy can report its model catalog not loaded yet (a network hiccup at startup): retry on a fresh session.
	transient: {
		detect: (text) => text.includes("plan model not specified") || text.includes("failed to construct executor"),
		maxRetries: 2,
		pauseMs: 2000,
		errorText: "Antigravity could not load its model catalog.",
	},
	emptyAnswer: {
		maxRetries: 2,
		nudge: (refusedNative) =>
			refusedNative
				? "Your previous turn tried to use a native tool, which is disabled in this environment. Do not call native tools: use only the pi_roam MCP tools (call_mcp_tool) for files, shell and other work, then answer the user."
				: "Your previous turn ended without a reply to the user (only internal reasoning was produced). Reply to the user's last message now; call a pi_roam MCP tool first if you need to act. Do not repeat tool calls that already succeeded.",
		errorText: "Antigravity ended the turn without an answer (only reasoning was returned). Retry the message.",
	},
};
