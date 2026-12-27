// The three ask tools: each spawns another agent CLI (Claude Code, Codex, Antigravity) in the session's working folder
// with its own tool loop, streams its JSONL events (or plain stdout for agy) through the peer adapter in lib/, and
// returns the final answer with the session/conversation id for follow-ups. Foreground runs only.

import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { resolve as resolvePath } from "node:path";
import { num, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { loadConfig } from "./config.ts";
import {
	buildAgyArgs,
	buildFinalPrompt,
	CONV_ID_RE,
	CONVERSATIONS_DIR,
	buildClaudeArgs,
	buildCodexArgs,
	REASONING_VALUES,
	SANDBOX_VALUES,
	cleanClaudeStderr,
	cleanCodexStderr,
	CLAUDE_SESSION_ID_RE,
	CODEX_SESSION_ID_RE,
	consumeClaudeEvent,
	consumeCodexEvent,
	emptyClaudeEventState,
	emptyCodexEventState,
	filterHiddenModels,
	levelToTier,
	MAX_TIMEOUT_MINUTES,
	mergeCatalog,
	newConversationId,
	parseModelLine,
	resolveAgyModel,
	RunSpawnError,
	runProcess,
	snapshotConversations,
	type ClaudeStreamEvent,
	type CodexEvent,
	type ModelEntry,
	type ResolvedModel,
} from "./lib/index.ts";
import { buildTimeBudgetNotice } from "./lib/text.ts";

const DEFAULT_TIMEOUT_MIN = 30;
const DISCOVERY_TIMEOUT_MS = 15_000;

/** `NAME` env var split like a shell would (quotes keep spaces), for extra CLI arguments. */
export function splitArgs(value: string | undefined): string[] {
	if (value === undefined || value.trim() === "") return [];
	const out: string[] = [];
	let current = "";
	let quote: '"' | "'" | undefined;
	for (const ch of value) {
		if (quote !== undefined) {
			if (ch === quote) quote = undefined;
			else current += ch;
		} else if (ch === '"' || ch === "'") quote = ch;
		else if (/\s/.test(ch)) {
			if (current !== "") {
				out.push(current);
				current = "";
			}
		} else current += ch;
	}
	if (current !== "") out.push(current);
	return out;
}

function footer(parts: readonly (readonly [string, string | number | undefined | null])[]): string {
	const shown = parts.filter(([, value]) => value !== undefined && value !== null && value !== "").map(([key, value]) => `${key}: ${value}`);
	return shown.length === 0 ? "" : `\n\n[${shown.join(" | ")}]`;
}

/** The session machine's working folder (the server machine only, like git-me: the CLIs run where Pi's server runs). */
async function workingFolder(harness: { readonly value: OpenHarness | undefined }, api: { conversationId: never }, context: never) {
	const open = harness.value;
	if (open === undefined) return { error: "no session machine is open yet" };
	const location = await open.location(conversationKey(api.conversationId), context);
	if (location === undefined) return { error: "this session works on no machine" };
	const env = await open.env(location, context);
	if (env === undefined) return { error: "this session's machine is not available" };
	const local = new NodeExecutionEnv({ cwd: "/" });
	if (env.id !== local.id) return { error: `this session works on another machine (${location.folder}); ask runs on the machine Pi Roam's server runs on` };
	return { cwd: env.cwd };
}


const CLAUDE_MODES = ["full", "read", "none"] as const;
const CLAUDE_EFFORTS = ["default", "low", "medium", "high", "xhigh"] as const;
const AGY_THINKING = ["low", "medium", "high", "xhigh"] as const;

function invalidChoice(tool: string, name: string, value: unknown, allowed: readonly string[]): string | undefined {
	if (value === undefined || value === "") return undefined;
	if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return undefined;
	return `${tool}: ${name} must be one of ${allowed.join(", ")} (got ${JSON.stringify(value)}).`;
}

function textOut(text: string) {
	return { output: [{ type: "text" as const, text }] };
}

/** The env for an agy child without the SSH session variables: agy treats SSH as headless and ignores the keyring login. */
function agyEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.SSH_CONNECTION;
	delete env.SSH_CLIENT;
	delete env.SSH_TTY;
	return env;
}

async function discoverAgyModels(binary: string): Promise<ModelEntry[]> {
	try {
		const outcome = await runProcess({ binary, args: ["models"], timeoutMs: DISCOVERY_TIMEOUT_MS, env: agyEnv() });
		if (outcome.exitCode !== 0) return [];
		return filterHiddenModels(
			outcome.stdoutRaw
				.split("\n")
				.map(parseModelLine)
				.filter((entry): entry is ModelEntry => entry !== null),
		);
	} catch {
		return [];
	}
}

/** The three ask tools. `harness` is the session's open harness, read for the working folder. */
export function askTools(harness: { readonly value: OpenHarness | undefined }) {
	const config = loadConfig();

	const askClaude = defineTool({
		name: "ask_claude",
		direct: true,
		description:
			"Ask Claude Code (claude CLI) to do a self-contained task in this workspace. Claude runs its own tool loop (read, edit, bash) and returns its final answer. Pass sessionId from a previous result to continue that Claude session. mode: full (default, edits and bash), read (analysis with file access, no mutations) or none (no tools). thinking: effort level (default, low, medium, high, xhigh).",
		parameters: obj({
			prompt: str({ description: "Self-contained task for Claude Code; include all context it needs." }),
			cwd: opt(str({ description: "Working folder; defaults to the session's working folder." })),
			model: opt(str({ description: "Model alias (sonnet, opus, haiku, fable) or full id." })),
			mode: opt(str({ description: "full (default), read or none." })),
			thinking: opt(str({ description: "default (omit), low, medium, high or xhigh." })),
			sessionId: opt(str({ description: "Resume a Claude session with this id (from a previous result)." })),
			timeoutMinutes: opt(num({ description: `Run cap in minutes (default ${DEFAULT_TIMEOUT_MIN}).` })),
			systemPrompt: opt(str({ description: "Replace Claude's system prompt (--system-prompt)." })),
			appendSystemPrompt: opt(str({ description: "Append to Claude's system prompt (--append-system-prompt)." })),
		}),
		execute: async (args, api, context) => {
			const agent = await api.agent(context);
			if (agent.model?.provider === "claude") return textOut("ask_claude: this session already runs through the Claude provider; use a subagent or another model instead of delegating to Claude again.");
			const folder = await workingFolder(harness, api as never, context as never);
			if ("error" in folder) return textOut(`ask_claude: ${folder.error}.`);
			const workdir = args.cwd === undefined ? folder.cwd : resolvePath(folder.cwd, args.cwd);
			const badMode = invalidChoice("ask_claude", "mode", args.mode, CLAUDE_MODES);
			if (badMode !== undefined) return textOut(badMode);
			const badEffort = invalidChoice("ask_claude", "thinking", args.thinking, CLAUDE_EFFORTS);
			if (badEffort !== undefined) return textOut(badEffort);
			const mode = (args.mode === "read" || args.mode === "none" || args.mode === "full" ? args.mode : config.claude.defaultMode);
			if (mode === "full" && !config.claude.allowFullMode) return textOut("ask_claude: mode 'full' is disabled by config (allowFullMode=false); use read or none.");
			const effort = typeof args.thinking === "string" && args.thinking !== "" ? args.thinking : config.claude.defaultEffort;
			const model = typeof args.model === "string" && args.model.trim() !== "" ? args.model.trim() : config.claude.defaultModel;
			if (model.startsWith("-")) return textOut(`ask_claude: model "${model}" starts with "-", not a valid model.`);
			const timeoutMin = args.timeoutMinutes ?? config.claude.timeoutMinutes;
			if (!(timeoutMin > 0 && Number.isFinite(timeoutMin) && timeoutMin <= MAX_TIMEOUT_MINUTES)) {
				return textOut(`ask_claude: timeoutMinutes must be positive and at most ${MAX_TIMEOUT_MINUTES}.`);
			}
			const sessionId = typeof args.sessionId === "string" && CLAUDE_SESSION_ID_RE.test(args.sessionId) ? args.sessionId : undefined;
			const argv = buildClaudeArgs({
				model,
				effort,
				mode,
				allowFullMode: config.claude.allowFullMode,
				systemPrompt: args.systemPrompt,
				appendSystemPrompt: args.appendSystemPrompt,
				sessionId,
				extraArgs: splitArgs(process.env.CLAUDE_EXTRA_ARGS),
			});
			const budget = buildTimeBudgetNotice(timeoutMin * 60_000);
			const prompt = budget ? `${args.prompt}\n\n${budget}` : args.prompt;
			const state = emptyClaudeEventState();
			const start = Date.now();
			try {
				const outcome = await runProcess({
					binary: process.env.CLAUDE_BIN ?? "claude",
					args: argv,
					stdin: prompt,
					cwd: workdir,
					timeoutMs: timeoutMin * 60_000,
					signal: context.abortSignal,
					onLine: (line) => {
						const trimmed = line.trim();
						if (trimmed === "") return;
						try {
							consumeClaudeEvent(JSON.parse(trimmed) as ClaudeStreamEvent, state);
						} catch {
							// Not a stream-json line.
						}
					},
				});
				const stderr = cleanClaudeStderr(outcome.stderr);
				const answer = state.finalMessage || state.assistantText;
				const durationMs = Date.now() - start;
				const lines: string[] = [];
				if (outcome.timedOut) lines.push(`ask_claude: timed out after ${timeoutMin} minutes.`);
				else if (outcome.aborted) lines.push("ask_claude: aborted.");
				else if (outcome.exitCode !== 0 || state.resultIsError) lines.push(`ask_claude: exited ${outcome.exitCode}${state.resultSubtype ? ` (${state.resultSubtype})` : ""}.`);
				if (answer !== "") lines.push(answer);
				if (stderr !== "") lines.push(`stderr:\n${stderr.slice(-4000)}`);
				if (answer === "" && lines.length === 0) lines.push("ask_claude: Claude returned no answer.");
				const usage = state.usage;
				lines[0] = lines[0] + footer([
					["sessionId", state.sessionId ?? sessionId],
					["model", model],
					["thinking", effort],
					["mode", mode],
					["duration", `${(durationMs / 1000).toFixed(1)}s`],
					["cost", state.costUsd === null ? undefined : `$${state.costUsd.toFixed(4)}`],
					["tokens", usage === null ? undefined : `${usage.inputTokens} in / ${usage.outputTokens} out`],
				]);
				return textOut(lines.join("\n\n"));
			} catch (error) {
				const message = error instanceof RunSpawnError ? `${error.message}${error.stderr ? `: ${error.stderr.slice(-2000)}` : ""}` : error instanceof Error ? error.message : String(error);
				return textOut(`ask_claude: failed to run claude: ${message}`);
			}
		},
	});

	const askCodex = defineTool({
		name: "ask_codex",
		direct: true,
		description:
			"Ask Codex (codex CLI) to do a self-contained task in this workspace. Codex runs its own tool loop and returns its final answer. Pass sessionId from a previous result to continue that Codex session. sandbox: danger-full-access (default), workspace-write or read-only. reasoningEffort: low, medium, high, xhigh, max or ultra.",
		parameters: obj({
			prompt: str({ description: "Self-contained task for Codex; include all context it needs." }),
			cwd: opt(str({ description: "Working folder; defaults to the session's working folder." })),
			model: opt(str({ description: "Model slug; omitted uses Codex's default." })),
			reasoningEffort: opt(str({ description: "low, medium, high, xhigh, max or ultra." })),
			sandbox: opt(str({ description: "danger-full-access (default), workspace-write or read-only." })),
			sessionId: opt(str({ description: "Resume a Codex session with this id (from a previous result)." })),
			timeoutMinutes: opt(num({ description: `Run cap in minutes (default ${DEFAULT_TIMEOUT_MIN}).` })),
		}),
		execute: async (args, api, context) => {
			const folder = await workingFolder(harness, api as never, context as never);
			if ("error" in folder) return textOut(`ask_codex: ${folder.error}.`);
			const workdir = args.cwd === undefined ? folder.cwd : resolvePath(folder.cwd, args.cwd);
			const badSandbox = invalidChoice("ask_codex", "sandbox", args.sandbox, SANDBOX_VALUES);
			if (badSandbox !== undefined) return textOut(badSandbox);
			const badReasoning = invalidChoice("ask_codex", "reasoningEffort", args.reasoningEffort, REASONING_VALUES);
			if (badReasoning !== undefined) return textOut(badReasoning);
			const sandbox = args.sandbox === "read-only" || args.sandbox === "workspace-write" || args.sandbox === "danger-full-access" ? args.sandbox : config.codex.defaultSandbox;
			const reasoning = typeof args.reasoningEffort === "string" && args.reasoningEffort !== "" ? args.reasoningEffort : config.codex.defaultReasoning;
			const requested = typeof args.model === "string" && args.model.trim() !== "" ? args.model.trim() : config.codex.defaultModel;
			const model = requested === "default" ? null : requested;
			if (model !== null && model.startsWith("-")) return textOut(`ask_codex: model "${model}" starts with "-", not a valid model.`);
			const timeoutMin = args.timeoutMinutes ?? config.codex.timeoutMinutes;
			if (!(timeoutMin > 0 && Number.isFinite(timeoutMin) && timeoutMin <= MAX_TIMEOUT_MINUTES)) {
				return textOut(`ask_codex: timeoutMinutes must be positive and at most ${MAX_TIMEOUT_MINUTES}.`);
			}
			const sessionId = typeof args.sessionId === "string" && CODEX_SESSION_ID_RE.test(args.sessionId) ? args.sessionId : undefined;
			const budget = buildTimeBudgetNotice(timeoutMin * 60_000);
			const prompt = budget ? `${args.prompt}\n\n${budget}` : args.prompt;
			const argv = buildCodexArgs({
				model,
				reasoning,
				sandbox,
				cwd: workdir,
				sessionId,
				extraArgs: splitArgs(process.env.CODEX_EXTRA_ARGS),
				prompt,
			});
			const state = emptyCodexEventState();
			const start = Date.now();
			try {
				const outcome = await runProcess({
					binary: process.env.CODEX_BIN ?? "codex",
					args: argv,
					cwd: workdir,
					timeoutMs: timeoutMin * 60_000,
					signal: context.abortSignal,
					onLine: (line) => {
						const trimmed = line.trim();
						if (trimmed === "") return;
						try {
							consumeCodexEvent(JSON.parse(trimmed) as CodexEvent, state);
						} catch {
							// Not a JSONL event.
						}
					},
				});
				const stderr = cleanCodexStderr(outcome.stderr);
				const durationMs = Date.now() - start;
				const lines: string[] = [];
				if (outcome.timedOut) lines.push(`ask_codex: timed out after ${timeoutMin} minutes.`);
				else if (outcome.aborted) lines.push("ask_codex: aborted.");
				else if (outcome.exitCode !== 0) lines.push(`ask_codex: exited ${outcome.exitCode}.`);
				if (state.finalMessage !== "") lines.push(state.finalMessage);
				if (stderr !== "") lines.push(`stderr:\n${stderr.slice(-4000)}`);
				if (lines.length === 0) lines.push("ask_codex: Codex returned no answer.");
				const usage = state.usage;
				lines[0] = lines[0] + footer([
					["sessionId", state.sessionId ?? sessionId],
					["model", requested],
					["reasoning", reasoning],
					["sandbox", sandbox],
					["duration", `${(durationMs / 1000).toFixed(1)}s`],
					["tokens", usage === null ? undefined : `${usage.inputTokens} in / ${usage.outputTokens} out`],
				]);
				return textOut(lines.join("\n\n"));
			} catch (error) {
				const message = error instanceof RunSpawnError ? `${error.message}${error.stderr ? `: ${error.stderr.slice(-2000)}` : ""}` : error instanceof Error ? error.message : String(error);
				return textOut(`ask_codex: failed to run codex: ${message}`);
			}
		},
	});

	const askAntigravity = defineTool({
		name: "ask_antigravity",
		direct: true,
		description:
			"Ask Antigravity (agy CLI) to do a self-contained task in this workspace. agy runs its own tool loop (read, write, edit, exec) and returns its final answer. Pass conversationId from a previous result to continue that conversation. model accepts aliases (flash, pro, gemini, sonnet, opus) or an exact agy model name. thinking: low, medium, high or xhigh.",
		parameters: obj({
			prompt: str({ description: "Self-contained task for Antigravity; include all context it needs." }),
			cwd: opt(str({ description: "Working folder; defaults to the session's working folder." })),
			model: opt(str({ description: "Alias (flash, pro, gemini, sonnet, opus) or exact agy model name." })),
			thinking: opt(str({ description: "low, medium, high or xhigh." })),
			conversationId: opt(str({ description: "Continue an agy conversation with this id (from a previous result)." })),
			timeoutMinutes: opt(num({ description: `Run cap in minutes (default ${DEFAULT_TIMEOUT_MIN}).` })),
		}),
		execute: async (args, api, context) => {
			const agent = await api.agent(context);
			if (agent.model?.provider === "antigravity") return textOut("ask_antigravity: this session already runs through the Antigravity provider; use a subagent or another model instead of delegating to Antigravity again.");
			const folder = await workingFolder(harness, api as never, context as never);
			if ("error" in folder) return textOut(`ask_antigravity: ${folder.error}.`);
			const workdir = args.cwd === undefined ? folder.cwd : resolvePath(folder.cwd, args.cwd);
			const badThinking = invalidChoice("ask_antigravity", "thinking", args.thinking, AGY_THINKING);
			if (badThinking !== undefined) return textOut(badThinking);
			const binary = process.env.AGY_BIN ?? "agy";
			const requested = typeof args.model === "string" && args.model.trim() !== "" ? args.model.trim() : config.antigravity.defaultModel;
			if (requested.startsWith("-")) return textOut(`ask_antigravity: model "${requested}" starts with "-", not a valid model.`);
			const thinking = typeof args.thinking === "string" && args.thinking !== "" ? args.thinking : undefined;
			const discovered = mergeCatalog(await discoverAgyModels(binary));
			const resolved: ResolvedModel = resolveAgyModel(requested, discovered, config.antigravity.defaultThinking, thinking ? levelToTier(thinking) : undefined) ?? { model: requested };
			const timeoutMin = args.timeoutMinutes ?? config.antigravity.timeoutMinutes;
			if (!(timeoutMin > 0 && Number.isFinite(timeoutMin) && timeoutMin <= MAX_TIMEOUT_MINUTES)) {
				return textOut(`ask_antigravity: timeoutMinutes must be positive and at most ${MAX_TIMEOUT_MINUTES}.`);
			}
			const conversationId = typeof args.conversationId === "string" && CONV_ID_RE.test(args.conversationId) ? args.conversationId : undefined;
			const budget = buildTimeBudgetNotice(timeoutMin * 60_000);
			const prompt = buildFinalPrompt(budget ? `${args.prompt}\n\n${budget}` : args.prompt, "accept-edits", false);
			const argv = buildAgyArgs({
				cwd: workdir,
				resolved,
				mode: "accept-edits",
				skipPermissions: config.antigravity.skipPermissions,
				conversationId: conversationId ?? null,
				timeoutMinutes: timeoutMin,
				extraArgs: splitArgs(process.env.AGY_EXTRA_ARGS),
				prompt,
			});
			const before = conversationId === undefined ? snapshotConversations(CONVERSATIONS_DIR) : null;
			let pid: number | undefined;
			const start = Date.now();
			try {
				const outcome = await runProcess({
					binary,
					args: argv,
					cwd: workdir,
					timeoutMs: timeoutMin * 60_000,
					signal: context.abortSignal,
					env: agyEnv(),
					onSpawn: (_kill, proc) => {
						pid = proc.pid;
					},
				});
				const durationMs = Date.now() - start;
				const found = conversationId ?? (before === null ? undefined : (newConversationId(CONVERSATIONS_DIR, before, { pid }) ?? undefined));
				const answer = outcome.stdoutRaw.trim();
				const lines: string[] = [];
				if (outcome.timedOut) lines.push(`ask_antigravity: timed out after ${timeoutMin} minutes.`);
				else if (outcome.aborted) lines.push("ask_antigravity: aborted.");
				else if (outcome.exitCode !== 0) lines.push(`ask_antigravity: exited ${outcome.exitCode}.`);
				if (answer !== "") lines.push(answer);
				if (outcome.stderr.trim() !== "") lines.push(`stderr:\n${outcome.stderr.trim().slice(-4000)}`);
				if (lines.length === 0) lines.push("ask_antigravity: agy returned no answer.");
				lines[0] = lines[0] + footer([
					["conversationId", found],
					["model", resolved.model],
					["thinking", resolved.effort ?? thinking],
					["duration", `${(durationMs / 1000).toFixed(1)}s`],
				]);
				return textOut(lines.join("\n\n"));
			} catch (error) {
				const message = error instanceof RunSpawnError ? `${error.message}${error.stderr ? `: ${error.stderr.slice(-2000)}` : ""}` : error instanceof Error ? error.message : String(error);
				return textOut(`ask_antigravity: failed to run agy: ${message}`);
			}
		},
	});

	return [askClaude, askCodex, askAntigravity];
}
