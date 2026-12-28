// The Codex ACP adapter (@agentclientprotocol/codex-acp): how to launch it, the provider adapter over the shared ACP
// core, and discovery of its model catalog. It uses the machine's Codex login; nothing else is configured.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AcpAdapter, type AcpPermissionOutcome, permissionOption } from "@estebanforge/pi-roam-acp-core/adapter";
import { AcpClient, type AcpConfigOption, parseConfigOptions } from "@estebanforge/pi-roam-acp-core/client";
import { type DiscoveredCodexModel, parseCodexCatalog, toCodexEffort } from "./models.ts";

export const ADAPTER_PACKAGE = "@agentclientprotocol/codex-acp";
export const ADAPTER_VERSION = "2.18.0";

/** How to spawn the adapter: a binary and its arguments. */
export interface AdapterCommand {
	command: string;
	args: string[];
}

/**
 * Resolves how to run the adapter: `CODEX_ACP_BIN` when set, else `codex-acp` on PATH, else
 * `npx --package @agentclientprotocol/codex-acp@<pinned> codex-acp` (cached after the first run).
 */
export function resolveAdapter(env: Record<string, string | undefined> = process.env): AdapterCommand {
	const custom = env.CODEX_ACP_BIN?.trim();
	if (custom) return { command: custom, args: [] };
	const pathEnv = env.PATH ?? "";
	for (const dir of pathEnv.split(path.delimiter)) {
		if (dir === "") continue;
		const candidate = path.join(dir, "codex-acp");
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return { command: candidate, args: [] };
		} catch {
			// Not here.
		}
	}
	return {
		command: "npx",
		args: ["-y", "--package", `${ADAPTER_PACKAGE}@${ADAPTER_VERSION}`, "--", "codex-acp"],
	};
}

/** Whether a Codex permission request names the Pi Roam MCP bridge tool (codex-acp marks MCP approvals in `_meta`, not by name). */
export function isBridgeTool(name: string): boolean {
	return (
		name === "" ||
		name === "call_mcp_tool" ||
		name.startsWith("mcp__pi_roam__") ||
		name.startsWith("pi_roam__") ||
		name.endsWith("__call_mcp_tool")
	);
}

/**
 * Codex marks an MCP tool approval with `_meta.is_mcp_tool_approval`: those are allowed (the pi_roam MCP server is the
 * session's tool bridge, and Pi Roam's own gates still guard writes). Every other permission request (Codex's native
 * shell and file tools) picks the reject option when offered, else cancels.
 */
export function permissionOutcome(params: unknown): AcpPermissionOutcome {
	const p = params as { _meta?: unknown } | null;
	const meta = typeof p?._meta === "object" && p._meta !== null ? (p._meta as { is_mcp_tool_approval?: unknown }) : undefined;
	if (meta?.is_mcp_tool_approval === true) {
		const allow = permissionOption(params, (kind) => kind === "allow_once") ?? permissionOption(params, (kind) => kind.startsWith("allow"));
		if (allow !== undefined) return { outcome: { outcome: "selected", optionId: allow.optionId } };
	}
	const reject =
		permissionOption(params, (kind) => kind === "reject_once") ??
		permissionOption(params, (kind) => kind.startsWith("reject")) ??
		permissionOption(params, (kind) => kind.startsWith("deny"));
	if (reject !== undefined) return { outcome: { outcome: "selected", optionId: reject.optionId } };
	return { outcome: { outcome: "cancelled" } };
}

/** Told to the agent when tools are bridged: use the MCP tools, not its native ones. */
const TOOLS_NOTE =
	"\n\nTools: use only the MCP tools listed by the pi_roam server (your native shell and file tools are restricted; calls to them are refused). Call the tools you need, wait for their results, then continue.";

/** The Codex provider's adapter over the shared ACP core. */
export const codexAdapter: AcpAdapter<DiscoveredCodexModel> = {
	name: "Codex",
	clientInfo: { name: "estebanforge.codexprovider", version: "0.1.0" },
	spawn(env) {
		const adapter = resolveAdapter(env);
		const merged: NodeJS.ProcessEnv = { ...process.env, ...env };
		// Codex starts read-only so its own shell and file tools cannot write around Pi Roam's gates; the MCP tools do the work.
		if (merged.INITIAL_AGENT_MODE === undefined || merged.INITIAL_AGENT_MODE === "") merged.INITIAL_AGENT_MODE = "read-only";
		return { command: adapter.command, args: adapter.args, env: merged };
	},
	toolsNote: TOOLS_NOTE,
	isBridgeTool,
	permissionOutcome,
	modelOption: (model, options) => ({ id: "model", value: options.discovered?.configValue ?? model.id }),
	effortOption: (options) => {
		const effort = toCodexEffort(options.reasoning, options.discovered?.efforts ?? [], options.discovered?.defaultEffort);
		return effort === undefined ? undefined : { id: "reasoning_effort", value: effort };
	},
	emptyAnswer: {
		maxRetries: 2,
		nudge: (refusedNative) =>
			refusedNative
				? "Your previous turn tried to use a native tool, which is restricted in this environment. Do not call native tools: use only the pi_roam MCP tools for files, shell and other work, then answer the user."
				: "Your previous turn ended without a reply to the user (only internal reasoning was produced). Reply to the user's last message now; call a pi_roam MCP tool first if you need to act. Do not repeat tool calls that already succeeded.",
		errorText: "Codex ended the turn without an answer (only reasoning was returned). Retry the message.",
	},
};

/** What one check of the adapter found. */
export interface CodexDiscovery {
	status: { state: "ready" | "missing" | "loggedOut" | "unknown"; detail: string };
	models: DiscoveredCodexModel[];
	version: string;
	command: string;
}

/** Spawns the adapter, opens a throwaway session and reads its model and reasoning-effort options, then closes it. */
export async function discoverCodex(env: Record<string, string | undefined> = process.env): Promise<CodexDiscovery> {
	const adapter = resolveAdapter(env);
	const command = [adapter.command, ...adapter.args].join(" ");
	const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "codex-acp-"));
	const merged: NodeJS.ProcessEnv = { ...process.env, ...env };
	if (merged.INITIAL_AGENT_MODE === undefined || merged.INITIAL_AGENT_MODE === "") merged.INITIAL_AGENT_MODE = "read-only";
	const client = new AcpClient({
		spawn: { command: adapter.command, args: adapter.args, env: merged },
		cwd: tempCwd,
		clientInfo: codexAdapter.clientInfo,
	});
	try {
		await client.initialize();
		const session = await client.newSession(tempCwd);
		const catalog = parseCodexCatalog(session.configOptions);
		await client.closeSession(session.sessionId).catch(() => {});
		if (catalog.models.length === 0) {
			return {
				status: { state: "unknown", detail: "the adapter listed no models" },
				models: [],
				version: ADAPTER_VERSION,
				command,
			};
		}
		return { status: { state: "ready", detail: "" }, models: catalog.models, version: ADAPTER_VERSION, command };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		const lower = message.toLowerCase();
		const state = /auth|login|sign in|unauthor/i.test(lower)
			? "loggedOut"
			: /not found|enoent/i.test(lower)
				? "missing"
				: "unknown";
		return { status: { state, detail: message.slice(0, 300) }, models: [], version: ADAPTER_VERSION, command };
	} finally {
		await client.close().catch(() => {});
		try {
			fs.rmSync(tempCwd, { recursive: true, force: true });
		} catch {
			// Best-effort temp directory cleanup.
		}
	}
}

/** Exports for tests and discovery that read the core's config-option shape. */
export { type AcpConfigOption, parseConfigOptions };
