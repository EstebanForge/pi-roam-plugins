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
import { buildPromptText, emptyUsage, lastUserText, mapStopReason, supportsConfigOption } from "./prompt-text.ts";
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
		if (session.acpSessionId !== "") await session.client.cancel(session.acpSessionId);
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

/** Only the agent's MCP bridge tool (`call_mcp_tool`) is allowed; every native tool is refused. */
function permissionOutcome(params: unknown): { outcome: { outcome: "selected"; optionId: string } | { outcome: "cancelled" } } {
	const p = params as { toolCall?: { name?: unknown }; options?: Array<{ optionId?: unknown; kind?: unknown }> } | null;
	const name = typeof p?.toolCall?.name === "string" ? p.toolCall.name : "";
	const options = Array.isArray(p?.options) ? p.options : [];
	const allow = options.find(
		(option) => typeof option?.kind === "string" && option.kind.startsWith("allow") && typeof option.optionId === "string",
	);
	if (name.startsWith("mcp__pi_roam__") && allow !== undefined) {
		return { outcome: { outcome: "selected", optionId: allow.optionId as string } };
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
		onPermission: async (params) => permissionOutcome(params),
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
	if (supportsConfigOption(configOptions, "model", modelValue)) {
		await client.setConfigOption(acpSessionId, "model", modelValue);
	}
	const effort = toClaudeEffort(options.reasoning, options.discovered?.efforts ?? [], options.discovered?.defaultEffort);
	if (effort && supportsConfigOption(configOptions, "effort", effort)) {
		await client.setConfigOption(acpSessionId, "effort", effort);
	}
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
			output.usage.output = est.outputTokens;
			output.usage.reasoning = est.reasoningTokens;
			output.usage.totalTokens = est.totalTokens;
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
					// Late calls: emit them now instead of waiting on the turn.
					park(session);
					return;
				}
				if (matched === 0) {
					// No result for any parked call: the park was lost. Start a fresh Claude session.
					await closeSession(sessionId);
					session = undefined;
				} else if (steering) {
					session.turn = undefined;
					await session.client.cancel(session.acpSessionId).catch(() => {});
				}
			}

			if (session === undefined) session = await openSession(sessionId, model, options, tools);
			session.tools = tools;

			// A parked turn resumes the agent; a new user turn sends the new message (or the full transcript on a fresh session).
			if (session.turn !== undefined && session.turn.done) session.turn = undefined;
			if (session.turn === undefined) {
				const fresh = !session.started;
				const base = fresh ? buildPromptText(context) : (lastUserText(context) ?? buildPromptText(context));
				const text = tools.length > 0 ? `${base}${TOOLS_NOTE}` : base;
				session.started = true;
				const turn: { promise: Promise<AcpPromptResult>; done: boolean } = {
					promise: session.client.prompt(session.acpSessionId, [{ type: "text", text }]),
					done: false,
				};
				session.turn = turn;
				void turn.promise.then(
					() => {
						turn.done = true;
					},
					() => {
						turn.done = true;
					},
				);
			}

			const turn = session.turn;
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
			session.onUpdate = (update) => {
				if (update.kind === "text") appendDelta("text", update.delta);
				else if (update.kind === "thought") appendDelta("thinking", update.delta);
			};
			session.onToolCall = () => {
				// Collect parallel tools/call requests that arrive together, then park.
				setTimeout(release, PARALLEL_WINDOW_MS);
			};
			session.onTurnEnd = release;
			turn.promise.then(release, release);
			await runDone;
			session.onUpdate = undefined;
			session.onToolCall = undefined;
			session.onTurnEnd = undefined;

			if (options.signal?.aborted) {
				finishAborted();
				return;
			}

			if (session.pending.size > 0) {
				// Park: the toolCall blocks go to Pi Roam, which runs the tools and calls us again with their results.
				park(session);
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
			session.turn = undefined;
			ensureStart();
			closeActiveBlock();
			if (result.usage) {
				output.usage.input = result.usage.inputTokens ?? 0;
				output.usage.output = result.usage.outputTokens ?? 0;
				output.usage.cacheRead = result.usage.cacheReadTokens ?? 0;
				output.usage.cacheWrite = result.usage.cacheWriteTokens ?? 0;
				if (result.usage.reasoningTokens !== undefined) output.usage.reasoning = result.usage.reasoningTokens;
				output.usage.totalTokens =
					result.usage.totalTokens ??
					output.usage.input + output.usage.output + output.usage.cacheRead + output.usage.cacheWrite;
			} else {
				const est = synthesizeUsage("", textBuf, thoughtBuf);
				output.usage.output = est.outputTokens;
				output.usage.reasoning = est.reasoningTokens;
				output.usage.totalTokens = est.totalTokens;
			}
			calculateCost(model, output.usage);
			const mapped = mapStopReason(result.stopReason);
			output.stopReason = mapped.stopReason;
			if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
			if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
				stream.push({ type: "error", reason: mapped.stopReason, error: output });
			} else {
				stream.push({ type: "done", reason: mapped.stopReason, message: output });
			}
			stream.end(output);
			return;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			finishError(redactText(message));
		} finally {
			options.signal?.removeEventListener("abort", onAbort);
		}
	})();

	return stream;
}
