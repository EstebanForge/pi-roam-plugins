// The Codex ACP adapter (@agentclientprotocol/codex-acp): how to launch it, the provider adapter over the shared ACP
// core, and discovery of its model catalog. It runs Codex with an isolated CODEX_HOME that holds only a symlink to the
// machine's Codex login, so the user's rules, hooks, MCP servers and plugins never reach the provider's sessions.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type AcpAdapter, type AcpPermissionOutcome, permissionOption } from "@estebanforge/pi-roam-acp-core/adapter";
import { windowPromptBudgetBytes } from "@estebanforge/pi-roam-acp-core/prompt-budget";
import { AcpClient, type AcpConfigOption, parseConfigOptions } from "@estebanforge/pi-roam-acp-core/client";
import { type DiscoveredCodexModel, parseCodexCatalog, toCodexEffort } from "./models.ts";

export const ADAPTER_PACKAGE = "@agentclientprotocol/codex-acp";
export const ADAPTER_VERSION = "2.18.0";

/**
 * Codex features turned off in the provider's sessions: the native shell and exec tools, image viewing, browser use
 * and apps. Pi Roam's MCP tools do the work; the native edit tool stays visible but its permission request is refused.
 * Web search is disabled too (it is an OpenAI-side tool that bypasses Pi Roam's gates).
 */
const CODEX_CONFIG_OVERRIDES = {
	web_search: "disabled",
	features: {
		shell_tool: false,
		unified_exec: false,
		unified_exec_tty: false,
		view_image: false,
		browser_use: false,
		apps: false,
	},
};

/** Where the provider keeps its isolated Codex home (outside the system temp dir, where Codex refuses its helpers). */
export function isolatedCodexHome(env: Record<string, string | undefined> = process.env): string {
	const cache = env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache");
	return path.join(cache, "pi-roam", "codex-provider", "home");
}

/**
 * Prepares the isolated CODEX_HOME: a directory with no config.toml, rules, hooks, MCP servers or plugins, and an
 * auth.json symlink to the user's Codex login. If Codex replaced the symlink while refreshing the login, the newer
 * token is copied back to the user's home first. Returns the isolated home path.
 */
export function prepareCodexHome(env: Record<string, string | undefined> = process.env): string {
	const realHome = env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
	const home = isolatedCodexHome(env);
	fs.mkdirSync(home, { recursive: true, mode: 0o700 });
	const realAuth = path.join(realHome, "auth.json");
	const isolatedAuth = path.join(home, "auth.json");
	try {
		const stat = fs.lstatSync(isolatedAuth);
		if (!stat.isSymbolicLink()) {
			const real = fs.statSync(realAuth, { throwIfNoEntry: false });
			if (real === undefined || stat.mtimeMs > real.mtimeMs) fs.copyFileSync(isolatedAuth, realAuth);
			fs.rmSync(isolatedAuth, { force: true });
		}
	} catch {
		// No auth.json in the isolated home yet (or it cannot be read): the symlink below handles it.
	}
	if (!fs.existsSync(isolatedAuth) && fs.existsSync(realAuth)) {
		try {
			fs.symlinkSync(realAuth, isolatedAuth);
		} catch {
			// Another session created the symlink first.
		}
	}
	return home;
}

/** The CODEX_CONFIG JSON for the provider: the user's overrides merged under the provider's disabled features. */
export function codexConfig(env: Record<string, string | undefined> = process.env): string {
	let existing: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(env.CODEX_CONFIG ?? "");
		if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed))
			existing = parsed as Record<string, unknown>;
	} catch {
		// No valid CODEX_CONFIG: start from an empty object.
	}
	const existingFeatures =
		existing.features !== null && typeof existing.features === "object" && !Array.isArray(existing.features)
			? (existing.features as Record<string, unknown>)
			: {};
	return JSON.stringify({
		...existing,
		...CODEX_CONFIG_OVERRIDES,
		features: { ...existingFeatures, ...CODEX_CONFIG_OVERRIDES.features },
	});
}

/** The complete environment for a Codex ACP process: isolated home, disabled native tools, forced read-only mode. */
export function codexEnv(env: Record<string, string | undefined> = process.env): NodeJS.ProcessEnv {
	const merged: NodeJS.ProcessEnv = { ...process.env, ...env };
	merged.CODEX_HOME = prepareCodexHome(merged);
	merged.CODEX_CONFIG = codexConfig(merged);
	// Always read-only: a mistyped or inherited mode must not fail open into workspace-write or full access.
	merged.INITIAL_AGENT_MODE = "read-only";
	return merged;
}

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
	const meta =
		typeof p?._meta === "object" && p._meta !== null ? (p._meta as { is_mcp_tool_approval?: unknown }) : undefined;
	if (meta?.is_mcp_tool_approval === true) {
		// Only allow once: allow_session/allow_always would persist an approval for the rest of the session.
		const allow = permissionOption(params, (kind) => kind === "allow_once");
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
		return { command: adapter.command, args: adapter.args, env: codexEnv(env) };
	},
	toolsNote: TOOLS_NOTE,
	// Codex's default window is 272k tokens; 300k bytes stays well inside it.
	promptBudgetBytes: 300_000,
	// Probed on gpt-6-luna (2026-12-31): a 900 KB prompt was answered intact (175k tokens of a 272k window), so a
	// compaction prompt can be sized from the window. 3 bytes/token is conservative (the probe text ran 4.7-5.1); the
	// cap is the largest prompt actually proven.
	compactionPromptBudget: (model) => windowPromptBudgetBytes(model.contextWindow, 3, 900_000),
	isBridgeTool,
	permissionOutcome,
	modelOption: (model, options) => ({ id: "model", value: options.discovered?.configValue ?? model.id }),
	effortOption: (options) => {
		const effort = toCodexEffort(
			options.reasoning,
			options.discovered?.efforts ?? [],
			options.discovered?.defaultEffort,
		);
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
	const merged = codexEnv(env);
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
		const state =
			/not logged in|logged out|please log ?in|sign ?in|login required|unauthor|authentication (failed|required)|\b401\b/i.test(
				lower,
			)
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
