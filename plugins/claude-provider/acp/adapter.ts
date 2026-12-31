// The Claude Code ACP adapter (@agentclientprotocol/claude-agent-acp): how to launch it, the provider adapter over the
// shared ACP core, and discovery of its model catalog. It uses the machine's Claude Code login; nothing else is
// configured.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type AcpAdapter,
	type AcpPermissionOutcome,
	bridgePermissionOutcome,
} from "@estebanforge/pi-roam-acp-core/adapter";
import { windowPromptBudgetBytes } from "@estebanforge/pi-roam-acp-core/prompt-budget";
import {
	AcpClient,
	type AcpConfigOption,
	type AcpRateLimitInfo,
	parseConfigOptions,
} from "@estebanforge/pi-roam-acp-core/client";
import { type DiscoveredClaudeModel, parseClaudeCatalog, toClaudeEffort } from "./models.ts";

export const ADAPTER_PACKAGE = "@agentclientprotocol/claude-agent-acp";
export const ADAPTER_VERSION = "0.120.1";

/** How to spawn the adapter: a binary and its arguments. */
export interface AdapterCommand {
	command: string;
	args: string[];
}

/**
 * Resolves how to run the adapter: `CLAUDE_AGENT_ACP_BIN` when set, else `claude-agent-acp` on PATH, else
 * `npx --package @agentclientprotocol/claude-agent-acp@<pinned> claude-agent-acp` (cached after the first run).
 */
export function resolveAdapter(env: Record<string, string | undefined> = process.env): AdapterCommand {
	const custom = env.CLAUDE_AGENT_ACP_BIN?.trim();
	if (custom) return { command: custom, args: [] };
	const pathEnv = env.PATH ?? "";
	for (const dir of pathEnv.split(path.delimiter)) {
		if (dir === "") continue;
		const candidate = path.join(dir, "claude-agent-acp");
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return { command: candidate, args: [] };
		} catch {
			// Not here.
		}
	}
	return {
		command: "npx",
		args: ["-y", "--package", `${ADAPTER_PACKAGE}@${ADAPTER_VERSION}`, "--", "claude-agent-acp"],
	};
}

/** Whether a Claude permission request is for the Pi Roam MCP bridge tool (the only tool allowed through). */
export function isBridgeTool(name: string): boolean {
	return name === "call_mcp_tool" || name.startsWith("mcp__pi_roam__") || name.endsWith("__call_mcp_tool");
}

/** Only the MCP bridge tool is allowed; every native tool is refused. */
export function permissionOutcome(params: unknown): AcpPermissionOutcome {
	return bridgePermissionOutcome(params, isBridgeTool);
}

const LIMIT_NAMES: Readonly<Record<string, string>> = {
	five_hour: "5-hour",
	seven_day: "weekly",
	seven_day_opus: "weekly Opus",
	seven_day_sonnet: "weekly Sonnet",
};

/** When a limit ends: a time today, or the day too, and how far off that is. */
function endingAt(at: number, now: number): string {
	const time = new Date(at).toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
	const day = new Date(at).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
	const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
	const minutes = Math.max(1, Math.round((at - now) / 60_000));
	const span = minutes < 60 ? `in ${minutes} min` : minutes < 24 * 60 ? `in ${Math.round(minutes / 60)} h` : undefined;
	return `${sameDay ? time : `${day}, ${time}`}${span === undefined ? "" : ` (${span})`}`;
}

/** What the person reads when their Claude plan's limit is reached, and when it ends. */
export function rateLimitMessage(info: AcpRateLimitInfo, now: number = Date.now()): string {
	const which = LIMIT_NAMES[info.rateLimitType ?? ""];
	const what = `Your Claude plan's ${which === undefined ? "" : `${which} `}limit is reached.`;
	const at = info.resetsAt === undefined ? Number.NaN : Date.parse(info.resetsAt);
	if (!Number.isFinite(at)) return `${what} Another model goes on until it ends.`;
	return `${what} It ends ${endingAt(at, now)}. Another model goes on until then.`;
}

/** Told to the agent when tools are bridged: use the MCP tools, not its native ones. */
const TOOLS_NOTE =
	"\n\nTools: use only the MCP tools listed by the pi_roam server (your own native file and shell tools are disabled; calls to them are refused). Call the tools you need, wait for their results, then continue.";

/** The Claude provider's adapter over the shared ACP core. */
export const claudeAdapter: AcpAdapter<DiscoveredClaudeModel> = {
	name: "Claude",
	clientInfo: { name: "estebanforge.claudeprovider", version: "0.1.0" },
	spawn(env) {
		const adapter = resolveAdapter(env);
		return { command: adapter.command, args: adapter.args, env: { ...process.env, ...env } };
	},
	// Built-in tools are disabled and user/project/local settings are ignored: only the Pi Roam MCP bridge tools are
	// offered, so Claude's own file/shell tools cannot bypass Pi Roam's gates.
	newSessionMeta: () => ({ claudeCode: { options: { tools: [], settingSources: [], permissionMode: "default" } } }),
	toolsNote: TOOLS_NOTE,
	// Claude's smallest window here is 200k tokens; 300k bytes stays well inside it.
	promptBudgetBytes: 300_000,
	// Probed on haiku (2026-12-31): a 550 KB prompt was answered intact (198.6k tokens of a 200k window), so a
	// compaction prompt can be sized from the window instead of the 300 KB default. 2 bytes/token is conservative for
	// code-heavy text (the probe text ran 2.75); the cap is the largest prompt actually proven.
	compactionPromptBudget: (model) => windowPromptBudgetBytes(model.contextWindow, 2, 550_000),
	isBridgeTool,
	permissionOutcome,
	modelOption: (model, options) => ({ id: "model", value: options.discovered?.configValue ?? model.id }),
	effortOption: (options) => {
		const effort = toClaudeEffort(
			options.reasoning,
			options.discovered?.efforts ?? [],
			options.discovered?.defaultEffort,
		);
		return effort === undefined ? undefined : { id: "effort", value: effort };
	},
	rateLimitText: (info) => rateLimitMessage(info),
	emptyAnswer: {
		maxRetries: 2,
		nudge: (refusedNative) =>
			refusedNative
				? "Your previous turn tried to use a native tool, which is disabled in this environment. Do not call native tools: use only the pi_roam MCP tools (call_mcp_tool) for files, shell and other work, then answer the user."
				: "Your previous turn ended without a reply to the user (only internal reasoning was produced). Reply to the user's last message now; call a pi_roam MCP tool first if you need to act. Do not repeat tool calls that already succeeded.",
		errorText: "Claude ended the turn without an answer (only reasoning was returned). Retry the message.",
	},
};

/** What one check of the adapter found. */
export interface ClaudeDiscovery {
	status: { state: "ready" | "missing" | "loggedOut" | "unknown"; detail: string };
	models: DiscoveredClaudeModel[];
	version: string;
	command: string;
}

/** Spawns the adapter, opens a throwaway session and reads its model and effort options, then closes it. */
export async function discoverClaude(env: Record<string, string | undefined> = process.env): Promise<ClaudeDiscovery> {
	const adapter = resolveAdapter(env);
	const command = [adapter.command, ...adapter.args].join(" ");
	const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "claude-acp-"));
	const client = new AcpClient({
		spawn: { command: adapter.command, args: adapter.args, env: { ...process.env, ...env } },
		cwd: tempCwd,
		clientInfo: claudeAdapter.clientInfo,
	});
	try {
		await client.initialize();
		const session = await client.newSession(tempCwd, claudeAdapter.newSessionMeta?.());
		const catalog = parseClaudeCatalog(session.configOptions);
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
