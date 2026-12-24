// Defaults for the three ask tools and an optional `~/.config/pi/ask.json` (`$XDG_CONFIG_HOME/pi`) overriding them.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface AskConfig {
	claude: { defaultModel: string; defaultEffort: string; defaultMode: "read" | "none" | "full"; allowFullMode: boolean; timeoutMinutes: number };
	codex: { defaultModel: string; defaultReasoning: string; defaultSandbox: "read-only" | "workspace-write" | "danger-full-access"; timeoutMinutes: number };
	antigravity: { defaultModel: string; defaultThinking: "low" | "medium" | "high" | "xhigh"; skipPermissions: boolean; timeoutMinutes: number };
}

export const DEFAULTS: AskConfig = {
	claude: { defaultModel: "sonnet", defaultEffort: "default", defaultMode: "full", allowFullMode: true, timeoutMinutes: 30 },
	codex: { defaultModel: "default", defaultReasoning: "medium", defaultSandbox: "danger-full-access", timeoutMinutes: 30 },
	antigravity: { defaultModel: "gemini-helium", defaultThinking: "medium", skipPermissions: true, timeoutMinutes: 30 },
};

export function configPath(): string {
	return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "pi", "ask.json");
}

function text(value: unknown, fallback: string): string {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback;
}

export function loadConfig(path: string = configPath()): AskConfig {
	const config: AskConfig = structuredClone(DEFAULTS);
	if (!existsSync(path)) return config;
	let raw: Record<string, unknown>;
	try {
		const parsed = JSON.parse(readFileSync(path, "utf-8")) as unknown;
		if (typeof parsed !== "object" || parsed === null) return config;
		raw = parsed as Record<string, unknown>;
	} catch {
		return config;
	}
	const section = (key: string) => {
		const value = raw[key];
		return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
	};
	const claude = section("claude");
	config.claude.defaultModel = text(claude.defaultModel, config.claude.defaultModel);
	config.claude.defaultEffort = text(claude.defaultEffort, config.claude.defaultEffort);
	if (claude.defaultMode === "read" || claude.defaultMode === "none" || claude.defaultMode === "full") config.claude.defaultMode = claude.defaultMode;
	if (typeof claude.allowFullMode === "boolean") config.claude.allowFullMode = claude.allowFullMode;
	if (typeof claude.timeoutMinutes === "number" && claude.timeoutMinutes > 0) config.claude.timeoutMinutes = claude.timeoutMinutes;
	const codex = section("codex");
	config.codex.defaultModel = text(codex.defaultModel, config.codex.defaultModel);
	config.codex.defaultReasoning = text(codex.defaultReasoning, config.codex.defaultReasoning);
	if (codex.defaultSandbox === "read-only" || codex.defaultSandbox === "workspace-write" || codex.defaultSandbox === "danger-full-access") {
		config.codex.defaultSandbox = codex.defaultSandbox;
	}
	if (typeof codex.timeoutMinutes === "number" && codex.timeoutMinutes > 0) config.codex.timeoutMinutes = codex.timeoutMinutes;
	const agy = section("antigravity");
	config.antigravity.defaultModel = text(agy.defaultModel, config.antigravity.defaultModel);
	if (agy.defaultThinking === "low" || agy.defaultThinking === "medium" || agy.defaultThinking === "high" || agy.defaultThinking === "xhigh") {
		config.antigravity.defaultThinking = agy.defaultThinking;
	}
	if (typeof agy.skipPermissions === "boolean") config.antigravity.skipPermissions = agy.skipPermissions;
	if (typeof agy.timeoutMinutes === "number" && agy.timeoutMinutes > 0) config.antigravity.timeoutMinutes = agy.timeoutMinutes;
	return config;
}
