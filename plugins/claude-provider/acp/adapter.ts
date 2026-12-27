// The Claude Code ACP adapter (@agentclientprotocol/claude-agent-acp): how to launch it and how to read its model
// catalog. It uses the machine's Claude Code login; nothing else is configured.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AcpClient } from "./client.ts";
import { parseClaudeCatalog, type DiscoveredClaudeModel } from "./models.ts";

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
		binary: adapter.command,
		args: adapter.args,
		cwd: tempCwd,
		env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
	});
	try {
		await client.initialize();
		const session = await client.newSession(tempCwd);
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
