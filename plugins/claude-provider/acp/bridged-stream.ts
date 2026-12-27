// The bridged stream: a Pi Roam model provider over the Claude ACP adapter with tool use. Pi Roam's current tools are
// exposed to the agent through the loopback MCP server (`bridge.ts`). When the agent calls one, the stream ends with a
// `toolCall` block and `stopReason: "toolUse"`; Pi Roam runs the tool and calls the provider again with the
// `toolResult`, which answers the parked MCP call and lets the agent continue. State is kept per `options.sessionId`
// (stable per conversation).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type Model,
	type SimpleStreamOptions,
	type Tool,
	type ToolCall,
	type ToolResultMessage,
	type TranscriptContext,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentTools,
	registerSessionResourceCleanup,
} from "@earendil-works/pi-roam/v1/worker";
import {
	type AgentSession,
	type McpContent,
	type McpToolResult,
	dropAllSessions,
	dropSession,
	ensureMcpServer,
	getSession,
	mcpServerEntry,
	newSessionRecord,
	rejectCall,
	resolveCall,
} from "./bridge.ts";
import { AcpClient, type AcpConfigOption, type AcpPromptResult } from "./client.ts";
import { resolveAdapter } from "./adapter.ts";
import { type DiscoveredClaudeModel, toClaudeEffort } from "./models.ts";
import { applySessionOptions, buildPromptText, emptyUsage, lastUserText, mapStopReason } from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

export interface BridgedStreamOptions extends SimpleStreamOptions {
	discovered?: DiscoveredClaudeModel;
	env?: Record<string, string>;
	cwd?: string;
}

/** How long a parked session waits for Pi Roam's tool result before the agent is closed. */
const PARK_TTL_MS = 10 * 60 * 1000;

/** How long parallel MCP tools/call requests are collected into one toolUse turn. */
const PARALLEL_WINDOW_MS = 50;

/** How many times a prompt that ended with only thoughts is continued before it is reported as failed. */
const MAX_EMPTY_RETRIES = 2;

/** What the agent is sent when a prompt ended without a reply: `refusedNative` when it tried a disabled native tool. */
export function emptyAnswerNudge(refusedNative: boolean): string {
	return refusedNative
		? "Your previous turn tried to use a native tool, which is disabled in this environment. Do not call native tools: use only the pi_roam MCP tools (call_mcp_tool) for files, shell and other work, then answer the user."
		: "Your previous turn ended without a reply to the user (only internal reasoning was produced). Reply to the user's last message now; call a pi_roam MCP tool first if you need to act. Do not repeat tool calls that already succeeded.";
}

/** Told to the agent when tools are bridged: use the MCP tools, not its native ones. */
const TOOLS_NOTE =
	"\n\nTools: use only the MCP tools listed by the pi_roam server (your own native file and shell tools are disabled; calls to them are refused). Call the tools you need, wait for their results, then continue.";

/** The toolCall ids each live session already emitted to Pi Roam (a call that arrived after the parallel window is not in this set yet). */
const emittedCalls = new WeakMap<AgentSession, Set<string>>();

function emittedOf(session: AgentSession): Set<string> {
	let set = emittedCalls.get(session);
	if (set === undefined) {
		set = new Set();
		emittedCalls.set(session, set);
	}
	return set;
}

registerSessionResourceCleanup((sessionId) => {
	if (sessionId === undefined) {
		dropAllSessions();
		return;
	}
	void closeSession(sessionId);
});

/** Closes the Claude session of `sessionId` and forgets it. */
async function closeSession(sessionId: string): Promise<void> {
	const session = getSession(sessionId);
	if (session === undefined) return;
	dropSession(session);
	try {
		if (session.acpSessionId !== "") session.client.cancel(session.acpSessionId);
	} catch {
		// The session may already be gone.
	}
	await session.client.close().catch(() => {});
	if (session.tempCwd !== undefined) {
		try {
			fs.rmSync(session.tempCwd, { recursive: true, force: true });
		} catch {
			// Best-effort temp directory cleanup.
		}
	}
}

/** Whether `params` asks permission for the MCP bridge tool (the only tool allowed through). */
export function isBridgePermission(params: unknown): boolean {
	const p = params as { toolCall?: { name?: unknown } } | null;
	const name = typeof p?.toolCall?.name === "string" ? p.toolCall.name : "";
	return name === "call_mcp_tool" || name.startsWith("mcp__pi_roam__") || name.endsWith("__call_mcp_tool");
}

/**
 * Only the MCP bridge tool is allowed; every native tool is refused. A refused native call picks the reject option
 * when the agent offers one (ACP "cancelled" cancels the agent's cascade and ends the turn with only thoughts), else
 * cancels.
 */
export function permissionOutcome(params: unknown): { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } } {
	const p = params as { options?: Array<{ optionId?: unknown; kind?: unknown }> } | null;
	const options = Array.isArray(p?.options) ? p.options : [];
	const pick = (test: (kind: string) => boolean) =>
		options.find((option) => typeof option?.kind === "string" && test(option.kind) && typeof option.optionId === "string");
	const allow = pick((kind) => kind.startsWith("allow"));
	if (isBridgePermission(params) && allow !== undefined) {
		return { outcome: { outcome: "selected", optionId: allow.optionId as string } };
	}
	const reject = pick((kind) => kind === "reject_once") ?? pick((kind) => kind.startsWith("reject")) ?? pick((kind) => kind.startsWith("deny"));
	if (reject !== undefined) {
		return { outcome: { outcome: "selected", optionId: reject.optionId as string } };
	}
	return { outcome: { outcome: "cancelled" } };
}

async function openSession(
	sessionId: string,
	model: Model<Api>,
	options: BridgedStreamOptions,
	tools: readonly Tool[],
): Promise<AgentSession> {
	const env = options.env ?? {};
	const adapter = resolveAdapter(env);
	const port = await ensureMcpServer();
	const tempCwd = fs.mkdtempSync(path.join(os.tmpdir(), "claude-acp-"));
	const cwd = options.cwd ?? tempCwd;
	let created: AgentSession | undefined;
	const client = new AcpClient({
		binary: adapter.command,
		args: adapter.args,
		cwd,
		env,
		mcpServers: () => (created === undefined ? [] : [mcpServerEntry(created, port)]),
		onUpdate: (_sid, update) => created?.onUpdate?.(update),
		onPermission: async (params) => {
			if (created !== undefined && !isBridgePermission(params)) created.refusedNative = true;
			return permissionOutcome(params);
		},
	});
	let session: AgentSession | undefined;
	try {
		await client.initialize();
		// Registered before session/new: the agent may list the tools as soon as the session opens.
		session = newSessionRecord(sessionId, client, tempCwd);
		session.tools = [...tools];
		created = session;
		const newSession = await client.newSession(cwd);
		session.acpSessionId = newSession.sessionId;
		await applyModelOptions(client, newSession.sessionId, newSession.configOptions, model, options);
		return session;
	} catch (error) {
		if (session !== undefined) dropSession(session);
		await client.close().catch(() => {});
		try {
			fs.rmSync(tempCwd, { recursive: true, force: true });
		} catch {
			// Best-effort temp directory cleanup.
		}
		throw error;
	}
}

async function applyModelOptions(
	client: AcpClient,
	acpSessionId: string,
	configOptions: AcpConfigOption[],
	model: Model<Api>,
	options: BridgedStreamOptions,
): Promise<void> {
	const modelValue = options.discovered?.configValue ?? model.id;
	const effort = toClaudeEffort(options.reasoning, options.discovered?.efforts ?? [], options.discovered?.defaultEffort);
	await applySessionOptions(
		client,
		acpSessionId,
		configOptions,
		modelValue,
		effort === undefined ? undefined : { id: "effort", value: effort },
	);
}

function mcpResultOf(msg: ToolResultMessage): McpToolResult {
	const content: McpContent[] = [];
	for (const item of msg.content) {
		if (item.type === "text") content.push({ type: "text", text: item.text });
		else if (item.type === "image") content.push({ type: "image", data: item.data, mimeType: item.mimeType });
	}
	return msg.isError ? { content, isError: true } : { content };
}

/** Arms the parked-session TTL: a session Pi Roam never continues is closed after PARK_TTL_MS. */
function armTtl(session: AgentSession): void {
	if (session.ttl !== undefined) clearTimeout(session.ttl);
	session.ttl = setTimeout(() => {
		void closeSession(session.sessionId);
	}, PARK_TTL_MS);
	session.ttl.unref?.();
}

export function streamClaudeBridged(
	model: Model<Api>,
	context: TranscriptContext,
	options: BridgedStreamOptions,
): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();
	const sessionId = options.sessionId;
	if (sessionId === undefined) {
		queueMicrotask(() => {
			stream.end();
		});
		return stream;
	}

	void (async () => {
		const output: AssistantMessage = {
			role: "assistant",
			content: [],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: emptyUsage(),
			stopReason: "stop",
			timestamp: Date.now(),
		};
		let started = false;
		let activeKind: "thinking" | "text" | undefined;
		let activeIndex: number | undefined;
		let textBuf = "";
		let thoughtBuf = "";

		const ensureStart = () => {
			if (started) return;
			started = true;
			stream.push({ type: "start", partial: output });
		};
		const closeActiveBlock = () => {
			if (activeIndex === undefined || !activeKind) return;
			const block = output.content[activeIndex];
			if (activeKind === "thinking" && block?.type === "thinking") {
				stream.push({ type: "thinking_end", contentIndex: activeIndex, content: block.thinking, partial: output });
			} else if (activeKind === "text" && block?.type === "text") {
				stream.push({ type: "text_end", contentIndex: activeIndex, content: block.text, partial: output });
			}
			activeIndex = undefined;
			activeKind = undefined;
		};
		const appendDelta = (kind: "thinking" | "text", delta: string) => {
			if (!delta) return;
			ensureStart();
			if (activeKind !== kind) {
				closeActiveBlock();
				activeKind = kind;
				activeIndex = output.content.length;
				if (kind === "thinking") {
					output.content.push({ type: "thinking", thinking: "" });
					stream.push({ type: "thinking_start", contentIndex: activeIndex, partial: output });
				} else {
					output.content.push({ type: "text", text: "" });
					stream.push({ type: "text_start", contentIndex: activeIndex, partial: output });
				}
			}
			const block = activeIndex !== undefined ? output.content[activeIndex] : undefined;
			if (kind === "thinking" && block?.type === "thinking") {
				thoughtBuf += delta;
				block.thinking += delta;
				stream.push({ type: "thinking_delta", contentIndex: activeIndex!, delta, partial: output });
			} else if (kind === "text" && block?.type === "text") {
				textBuf += delta;
				block.text += delta;
				stream.push({ type: "text_delta", contentIndex: activeIndex!, delta, partial: output });
			}
		};
		const finishError = (message: string) => {
			closeActiveBlock();
			output.stopReason = "error";
			output.errorMessage = message;
			stream.push({ type: "error", reason: "error", error: output });
			stream.end(output);
		};
		const finishAborted = () => {
			closeActiveBlock();
			output.stopReason = "aborted";
			stream.push({ type: "error", reason: "aborted", error: output });
			stream.end(output);
		};
		const onAbort = () => {
			const session = getSession(sessionId);
			if (session === undefined) return;
			session.turn = undefined;
			void closeSession(sessionId);
		};
		options.signal?.addEventListener("abort", onAbort, { once: true });

		/** Emits the parked calls as toolCall blocks and ends the stream with `toolUse`. */
		const park = (session: AgentSession) => {
			ensureStart();
			closeActiveBlock();
			const emitted = emittedOf(session);
			for (const call of [...session.pending.values()]) {
				emitted.add(call.toolCallId);
				const index = output.content.length;
				const toolCall: ToolCall = {
					type: "toolCall",
					id: call.toolCallId,
					name: call.name,
					arguments: call.args as ToolCall["arguments"],
				};
				output.content.push(toolCall);
				stream.push({ type: "toolcall_start", contentIndex: index, partial: output });
				stream.push({ type: "toolcall_delta", contentIndex: index, delta: JSON.stringify(call.args), partial: output });
				stream.push({ type: "toolcall_end", contentIndex: index, toolCall, partial: output });
			}
			const est = synthesizeUsage("", textBuf, thoughtBuf);
			output.usage.output += est.outputTokens;
			output.usage.reasoning = (output.usage.reasoning ?? 0) + est.reasoningTokens;
			output.usage.totalTokens += est.totalTokens;
			calculateCost(model, output.usage);
			output.stopReason = "toolUse";
			stream.push({ type: "done", reason: "toolUse", message: output });
			stream.end(output);
			armTtl(session);
		};

		try {
			if (options.signal?.aborted) {
				finishAborted();
				return;
			}
			const tools = getCurrentTools(context.messages);
			const toolResults = context.messages.filter((msg): msg is ToolResultMessage => msg.role === "toolResult");
			const lastMessage = context.messages[context.messages.length - 1];

			let session = getSession(sessionId);
			if (session?.ttl !== undefined) {
				clearTimeout(session.ttl);
				session.ttl = undefined;
			}

			// A new user message after tool results steers the run: the in-flight turn is cancelled and a new prompt sent.
			const steering = lastMessage?.role === "user";

			// Answer the parked MCP calls with the tool results of this context.
			if (session !== undefined && session.pending.size > 0) {
				const byId = new Map(toolResults.map((msg) => [msg.toolCallId, msg]));
				const emitted = emittedOf(session);
				let matched = 0;
				for (const toolCallId of [...session.pending.keys()]) {
					const result = byId.get(toolCallId);
					if (result !== undefined) {
						resolveCall(session, toolCallId, mcpResultOf(result));
						matched++;
					}
				}
				// Emitted calls whose result never arrived are rejected so the agent can recover; what stays pending is
				// a late call that arrived after the parallel window and was never emitted.
				for (const toolCallId of [...session.pending.keys()]) {
					if (emitted.has(toolCallId)) rejectCall(session, toolCallId, "No tool result arrived for this call.");
				}
				if (session.pending.size > 0) {
					if (steering) {
						// Late calls of a superseded turn: refuse them so no tool of the old turn runs now.
						for (const toolCallId of [...session.pending.keys()]) {
							rejectCall(session, toolCallId, "The turn was superseded by a new message.");
						}
					} else {
						// Late calls: emit them now instead of waiting on the turn.
						park(session);
						return;
					}
				}
				if (matched === 0) {
					// No result for any parked call: the park was lost. Start a fresh Claude session.
					await closeSession(sessionId);
					session = undefined;
				} else if (steering) {
					// Cancel the in-flight turn and let it settle before the new prompt, so its late updates cannot reach it.
					const previous = session.turn;
					session.turn = undefined;
					session.client.cancel(session.acpSessionId);
					if (previous !== undefined) {
						try {
							await previous.promise;
						} catch {
							await closeSession(sessionId);
							session = undefined;
						}
					}
				}
			}

			if (session === undefined) session = await openSession(sessionId, model, options, tools);
			const active = session;
			active.tools = tools;

			/** A corrective prompt for the next prompt (a continuation after one that ended with only thoughts). */
			let pendingPrompt: string | undefined;
			let emptyRetries = 0;
			for (;;) {
				if (options.signal?.aborted) {
					finishAborted();
					return;
				}
				// A parked turn resumes the agent; a new user turn sends the new message (or the full transcript on a fresh session).
				if (active.turn !== undefined && active.turn.done) active.turn = undefined;
				if (active.turn === undefined) {
					const fresh = !active.started;
					const base = pendingPrompt ?? (fresh ? buildPromptText(context) : (lastUserText(context) ?? buildPromptText(context)));
					const text = pendingPrompt === undefined && tools.length > 0 ? `${base}${TOOLS_NOTE}` : base;
					pendingPrompt = undefined;
					// A new prompt: its own usage estimate and its own native-tool refusal record (a parked turn keeps both).
					textBuf = "";
					thoughtBuf = "";
					active.refusedNative = false;
					active.started = true;
					const turn: { promise: Promise<AcpPromptResult>; done: boolean } = {
						promise: active.client.prompt(active.acpSessionId, [{ type: "text", text }]),
						done: false,
					};
					active.turn = turn;
					void turn.promise.then(
						() => {
							turn.done = true;
						},
						() => {
							turn.done = true;
						},
					);
				}

				const turn = active.turn;
				let settled = false;
				let releaseRun: (() => void) | undefined;
				const runDone = new Promise<void>((resolve) => {
					releaseRun = resolve;
				});
				const release = () => {
					if (settled) return;
					settled = true;
					releaseRun?.();
				};
				active.onUpdate = (update) => {
					if (update.kind === "text") appendDelta("text", update.delta);
					else if (update.kind === "thought") appendDelta("thinking", update.delta);
				};
				active.onToolCall = () => {
					// Collect parallel tools/call requests that arrive together, then park.
					setTimeout(release, PARALLEL_WINDOW_MS);
				};
				active.onTurnEnd = release;
				turn.promise.then(release, release);
				await runDone;
				active.onUpdate = undefined;
				active.onToolCall = undefined;
				active.onTurnEnd = undefined;

				if (options.signal?.aborted) {
					finishAborted();
					return;
				}

				if (active.pending.size > 0) {
					// Park: the toolCall blocks go to Pi Roam, which runs the tools and calls us again with their results.
					park(active);
					return;
				}

				let result: AcpPromptResult;
				try {
					result = await turn.promise;
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					await closeSession(sessionId);
					finishError(redactText(message));
					return;
				}
				active.turn = undefined;
				ensureStart();
				closeActiveBlock();
				// Usage adds up across the prompts of this stream call (a continued turn runs several).
				if (result.usage) {
					const input = result.usage.inputTokens ?? 0;
					const outputTokens = result.usage.outputTokens ?? 0;
					const cacheRead = result.usage.cacheReadTokens ?? 0;
					const cacheWrite = result.usage.cacheWriteTokens ?? 0;
					output.usage.input += input;
					output.usage.output += outputTokens;
					output.usage.cacheRead += cacheRead;
					output.usage.cacheWrite += cacheWrite;
					if (result.usage.reasoningTokens !== undefined) {
						output.usage.reasoning = (output.usage.reasoning ?? 0) + result.usage.reasoningTokens;
					}
					output.usage.totalTokens += result.usage.totalTokens ?? input + outputTokens + cacheRead + cacheWrite;
				} else {
					const est = synthesizeUsage("", textBuf, thoughtBuf);
					output.usage.output += est.outputTokens;
					output.usage.reasoning = (output.usage.reasoning ?? 0) + est.reasoningTokens;
					output.usage.totalTokens += est.totalTokens;
				}
				calculateCost(model, output.usage);
				const mapped = mapStopReason(result.stopReason);
				const answered = output.content.some(
					(block) => (block.type === "text" && block.text.trim() !== "") || block.type === "toolCall",
				);
				if (mapped.stopReason === "stop" && !answered) {
					// The agent ended the prompt with only thoughts (for example after a refused native tool cancelled its
					// cascade): continue the same session with a corrective prompt before reporting a failure.
					if (emptyRetries < MAX_EMPTY_RETRIES) {
						emptyRetries++;
						pendingPrompt = emptyAnswerNudge(active.refusedNative === true);
						active.refusedNative = false;
						continue;
					}
					finishError("Claude ended the turn without an answer (only reasoning was returned). Retry the message.");
					return;
				}
				output.stopReason = mapped.stopReason;
				if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
				if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
					stream.push({ type: "error", reason: mapped.stopReason, error: output });
				} else {
					stream.push({ type: "done", reason: mapped.stopReason, message: output });
				}
				stream.end(output);
				return;
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			finishError(redactText(message));
		} finally {
			options.signal?.removeEventListener("abort", onAbort);
		}
	})();

	return stream;
}
