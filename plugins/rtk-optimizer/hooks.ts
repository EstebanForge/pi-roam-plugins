// Tool hooks over the pi-rtk-optimizer engine in lib/: `beforeTool` rewrites a bash command to its rtk equivalent
// through `rtk rewrite` (rewrite mode) or leaves it alone (suggest mode has no UI notice to show), `afterTool`
// compacts noisy bash/read/grep output. Config is `~/.config/pi/rtk-optimizer/config.json`, read on every call.

import type { Context } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { hook, NodeExecutionEnv, ToolTask, type ToolExecutionResult } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { computeRewriteDecision } from "./lib/command-rewriter.ts";
import { loadRtkIntegrationConfig } from "./lib/config-store.ts";
import { compactToolResult } from "./lib/output-compactor.ts";
import { execCommand } from "./lib/process.ts";
import { applyRtkCommandEnvironment } from "./lib/rtk-command-environment.ts";
import { resolveRtkExecutable } from "./lib/rtk-executable-resolver.ts";
import { applyRewrittenCommandShellSafetyFixups } from "./lib/rewrite-pipeline-safety.ts";
import { shouldRequireRtkAvailabilityForCommandHandling, shouldSkipCommandHandlingWhenRtkMissing } from "./lib/runtime-guard.ts";
import type { RuntimeStatus } from "./lib/types.ts";

const RUNTIME_CHECK_TTL_MS = 30_000;

/** Shell tool names whose output is compacted like bash output. */
const SHELL_OUTPUT_TOOL_NAMES = new Set(["bash", "exec_command", "write_stdin"]);

export type RtkRuntime = {
	status(): Promise<RuntimeStatus>;
};

/** The rtk availability probe, cached for 30s: `rtk --version` through the resolved executable. */
export function makeRuntime(): RtkRuntime {
	let cached: RuntimeStatus = { rtkAvailable: false };
	let checkedAt = 0;
	return {
		status: async () => {
			const now = Date.now();
			if (checkedAt !== 0 && now - checkedAt <= RUNTIME_CHECK_TTL_MS) return cached;
			checkedAt = now;
			const resolution = await resolveRtkExecutable();
			const result = await execCommand(resolution.command, ["--version"], { timeout: 5000 });
			cached =
				result.code === 0
					? {
							rtkAvailable: true,
							lastCheckedAt: now,
							rtkExecutablePath: resolution.resolvedPath,
							rtkExecutableCommand: resolution.command,
							rtkExecutableResolver: resolution.resolver,
							rtkExecutableResolutionWarning: resolution.warning,
						}
					: {
							rtkAvailable: false,
							lastCheckedAt: now,
							lastError: `${result.stderr} ${result.stdout}`.trim() || `exit ${result.code}`,
							rtkExecutablePath: resolution.resolvedPath,
							rtkExecutableCommand: resolution.command,
							rtkExecutableResolver: resolution.resolver,
							rtkExecutableResolutionWarning: resolution.warning,
						};
			return cached;
		},
	};
}

function textOutput(output: ToolExecutionResult["output"]): unknown[] | undefined {
	return output as unknown[] | undefined;
}

/** The rewritten bash arguments, or undefined when the command stays as it is. */
export async function rewriteBashArguments(runtime: RtkRuntime, name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | undefined> {
	if (name !== "bash") return undefined;
	const config = loadRtkIntegrationConfig().config;
	if (!config.enabled || config.mode !== "rewrite") return undefined;
	const rawCommand = typeof args.command === "string" ? args.command : "";
	if (rawCommand.trim() === "") return undefined;
	let status: RuntimeStatus = { rtkAvailable: false };
	if (shouldRequireRtkAvailabilityForCommandHandling(config)) status = await runtime.status();
	if (shouldSkipCommandHandlingWhenRtkMissing(config, status)) return undefined;
	const decision = await computeRewriteDecision(rawCommand, config, status.rtkExecutableCommand ? { executableResolution: { command: status.rtkExecutableCommand, resolvedPath: status.rtkExecutablePath, resolver: status.rtkExecutableResolver === "where" ? "where" : "which", warning: status.rtkExecutableResolutionWarning } } : {});
	if (!decision.changed) return undefined;
	const rewritten = applyRewrittenCommandShellSafetyFixups(applyRtkCommandEnvironment(decision.rewrittenCommand));
	return rewritten === rawCommand ? undefined : { ...args, command: rewritten };
}

/** The compacted output of a tool result, or undefined when nothing changed or the tool is not compacted. */
export function compactResultOutput(
	name: string,
	args: Record<string, unknown>,
	output: ToolExecutionResult["output"],
	isError = false,
): ToolExecutionResult["output"] | undefined {
	const config = loadRtkIntegrationConfig().config;
	if (!config.enabled || !config.outputCompaction.enabled) return undefined;
	if (!SHELL_OUTPUT_TOOL_NAMES.has(name) && name !== "read" && name !== "grep") return undefined;
	const content = textOutput(output);
	if (content === undefined || content.length === 0) return undefined;
	const outcome = compactToolResult({ toolName: name, input: args, content, isError } as never, config);
	if (!outcome.changed || outcome.content === undefined) return undefined;
	return outcome.content as ToolExecutionResult["output"];
}

/** Whether the conversation's tools run on the machine this server runs on: `rtk` must exist there for a rewrite. */
export function serverMachineCheck(harness: { readonly value: OpenHarness | undefined }): (conversationId: unknown, context: Context) => Promise<boolean> {
	return async (conversationId, context) => {
		try {
			const open = harness.value;
			if (open === undefined) return false;
			const location = await open.location(conversationKey(conversationId as never), context);
			if (location === undefined) return false;
			const env = await open.env(location, context);
			if (env === undefined) return false;
			return env.id === new NodeExecutionEnv({ cwd: "/" }).id;
		} catch {
			return false;
		}
	};
}

/** The rtk hooks: bash rewrite before the call (only where the session runs on this machine), output compaction before the result is committed. */
export function rtkHooks(
	runtime: RtkRuntime = makeRuntime(),
	isServerMachine: (conversationId: unknown, context: Context) => Promise<boolean> = async () => true,
) {
	return [
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (call.name !== "bash") return undefined;
				if (!(await isServerMachine(api.conversationId, context))) return undefined;
				const rewritten = await rewriteBashArguments(runtime, call.name, (call.arguments ?? {}) as Record<string, unknown>);
				return rewritten === undefined ? undefined : { arguments: rewritten as never };
			},
			afterTool: async (call, result) => {
				// Nested calls feed a code-mode script, not the model: leave their results uncompacted.
				if (call.parent !== undefined) return undefined;
				const output = compactResultOutput(call.name, (call.arguments ?? {}) as Record<string, unknown>, result.output, result.isError === true);
				return output === undefined ? undefined : { ...result, output };
			},
		}),
	];
}
