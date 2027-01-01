// The bridged stream: a Pi Roam model provider over an ACP CLI with tool use. Pi Roam's current tools are exposed to
// the agent through the loopback MCP server (`bridge.ts`). When the agent calls one, the stream ends with a `toolCall`
// block and `stopReason: "toolUse"`; Pi Roam runs the tool and calls the provider again with the `toolResult`, which
// answers the parked MCP call and lets the agent continue. State is kept per `options.sessionId` (stable per
// conversation).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
	type Api,
	type AssistantMessage,
	type AssistantMessageEventStream,
	calculateCost,
	createAssistantMessageEventStream,
	getCurrentTools,
	type Model,
	registerSessionResourceCleanup,
	type Tool,
	type ToolCall,
	type ToolResultMessage,
	type TranscriptContext,
} from "@earendil-works/pi-roam/v1/worker";
import { type AcpAdapter, type AcpStreamOptions, permissionAllowed, quotaMessage } from "./adapter.ts";
import {
	type AgentSession,
	dropAllSessions,
	dropSession,
	ensureMcpServer,
	getSession,
	type McpContent,
	type McpToolResult,
	mcpServerEntry,
	newSessionRecord,
	rejectCall,
	resolveCall,
} from "./bridge.ts";
import { type AcpImageBlock, AcpClient, type AcpPromptResult } from "./client.ts";
import { applyModelOptions } from "./options.ts";
import {
	buildPromptText,
	clipPromptText,
	currentInputImages,
	emptyUsage,
	lastUserText,
	mapStopReason,
	PROMPT_BUDGET_BYTES,
	userImages,
	userTextSince,
} from "./prompt-text.ts";
import { redactText } from "./redact.ts";
import {
	forgetSaved,
	pruneSaved,
	readSaved,
	type SavedSession,
	sessionCwd,
	sessionKey,
	writeSaved,
} from "./session-store.ts";
import { synthesizeUsage } from "./usage-estimate.ts";

/** How long a parked session waits for Pi Roam's tool result before the agent is closed. */
const PARK_TTL_MS = 10 * 60 * 1000;

/** How long parallel MCP tools/call requests are collected into one toolUse turn. */
const PARALLEL_WINDOW_MS = 50;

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

/** Forgets what was kept of `session` across restarts (the Pi session is over). */
function forgetSessionFiles(session: AgentSession): void {
	if (session.stateDir !== undefined && session.stateKey !== undefined)
		void forgetSaved(session.stateDir, session.stateKey).catch(() => {});
}

registerSessionResourceCleanup((sessionId) => {
	// Only closes: a worker closing to restart runs this too, and the record on disk is what the next worker resumes.
	// Stop and session cleanup paths forget explicitly; stale records are pruned after a week.
	if (sessionId === undefined) {
		dropAllSessions();
		return;
	}
	void closeSession(sessionId);
});

/** Closes the session of `sessionId` and forgets it. */
export async function closeSession(sessionId: string): Promise<void> {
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

async function openSession<D>(
	adapter: AcpAdapter<D>,
	sessionId: string,
	model: Model<Api>,
	options: AcpStreamOptions<D>,
	tools: readonly Tool[],
	resume?: SavedSession,
): Promise<AgentSession> {
	// The worker's environment is the fallback: adapters resolve their CLI from PATH and their *_BIN overrides there.
	const env: Record<string, string> = options.env ?? (process.env as Record<string, string>);
	const spec = adapter.spawn(env);
	const port = await ensureMcpServer();
	const stateDir = options.stateDir;
	const stateKey = stateDir === undefined ? undefined : sessionKey(adapter.name, sessionId);
	const persistent = stateDir !== undefined && stateKey !== undefined ? sessionCwd(stateDir, stateKey) : undefined;
	// A throwaway folder only when nothing is kept across restarts.
	const tempCwd = persistent === undefined ? fs.mkdtempSync(path.join(os.tmpdir(), "acp-")) : undefined;
	const cwd =
		resume !== undefined && fs.existsSync(resume.cwd)
			? resume.cwd
			: (options.cwd ?? persistent ?? tempCwd ?? os.tmpdir());
	let created: AgentSession | undefined;
	const client = new AcpClient({
		spawn: spec,
		cwd,
		clientInfo: adapter.clientInfo,
		mcpServers: () => (created === undefined ? [] : [mcpServerEntry(created, port)]),
		onUpdate: (_sid, update) => created?.onUpdate?.(update),
		onPermission: async (params) => {
			const outcome = adapter.permissionOutcome(params);
			// Mark a refused native tool from the outcome, not the tool name: Codex's native permission requests carry no name.
			if (created !== undefined && !permissionAllowed(params, outcome)) created.refusedNative = true;
			return outcome;
		},
	});
	let session: AgentSession | undefined;
	try {
		await client.initialize();
		// Registered before session/new: the agent may list the tools as soon as the session opens.
		session = newSessionRecord(sessionId, client, tempCwd);
		session.tools = [...tools];
		session.cwd = cwd;
		if (stateDir !== undefined && stateKey !== undefined) {
			session.stateDir = stateDir;
			session.stateKey = stateKey;
		}
		created = session;
		if (resume !== undefined) {
			try {
				// Resume the conversation where the agent left it: no transcript is sent again, and its cache stays warm.
				const resumed = await client.resumeSession(resume.acpSessionId, cwd, adapter.newSessionMeta?.());
				session.acpSessionId = resume.acpSessionId;
				session.configOptions = resumed.configOptions;
				session.started = true;
				session.messageCount = resume.messageCount;
				session.lastTimestamp = resume.lastTimestamp;
				session.appliedOptions = undefined;
				return session;
			} catch {
				// Gone, or this adapter can't resume it: begin anew with the whole transcript.
				if (stateDir !== undefined && stateKey !== undefined) void forgetSaved(stateDir, stateKey).catch(() => {});
				dropSession(session);
				await client.close().catch(() => {});
				if (tempCwd !== undefined) {
					try {
						fs.rmSync(tempCwd, { recursive: true, force: true });
					} catch {
						// Best-effort temp directory cleanup.
					}
				}
				return openSession(adapter, sessionId, model, options, tools);
			}
		}
		const newSession = await client.newSession(cwd, adapter.newSessionMeta?.());
		session.acpSessionId = newSession.sessionId;
		session.configOptions = await applyModelOptions(
			adapter,
			client,
			newSession.sessionId,
			newSession.configOptions,
			model,
			options,
		);
		session.appliedOptions = optionKey(adapter, model, options);
		if (stateDir !== undefined) void pruneSaved(stateDir).catch(() => {});
		return session;
	} catch (error) {
		if (session !== undefined) dropSession(session);
		await client.close().catch(() => {});
		if (tempCwd !== undefined) {
			try {
				fs.rmSync(tempCwd, { recursive: true, force: true });
			} catch {
				// Best-effort temp directory cleanup.
			}
		}
		throw error;
	}
}

/** Whether `context` no longer holds the turn a saved session ends at: rewound, compacted, or another provider answered. */
function divergedFromSaved(record: SavedSession, context: TranscriptContext, model: Model<Api>): boolean {
	// A shorter transcript is a compaction or rewind: the saved session still has the history that was taken out.
	if (context.messages.length < record.messageCount) return true;
	const boundary = context.messages.findIndex(
		(msg) => (msg as { readonly timestamp?: number }).timestamp === record.lastTimestamp,
	);
	// The saved answer must still stand exactly where it stood: anything shifted before it is a rewrite.
	if (boundary !== record.messageCount - 1) return true;
	for (let index = boundary + 1; index < context.messages.length; index++) {
		const msg = context.messages[index] as
			| { readonly role?: unknown; readonly api?: unknown; readonly provider?: unknown }
			| undefined;
		if (msg?.role !== "assistant") continue;
		if (msg.api !== model.api || msg.provider !== model.provider) return true;
	}
	return false;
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

/** Waits `ms`, ending early when `signal` aborts. */
function abortablePause(ms: number, signal: AbortSignal | undefined): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** The model and effort choices the adapter would apply now, as one comparable key. */
function optionKey<D>(adapter: AcpAdapter<D>, model: Model<Api>, options: AcpStreamOptions<D>): string {
	const modelChoice = adapter.modelOption(model, options);
	const effortChoice = adapter.effortOption(options);
	return JSON.stringify([
		modelChoice?.id ?? "",
		modelChoice?.value ?? "",
		effortChoice?.id ?? "",
		effortChoice?.value ?? "",
	]);
}

/** Reapplies the model and effort options when they changed since the session last had them (a live conversation). */
async function syncModelOptions<D>(
	session: AgentSession,
	adapter: AcpAdapter<D>,
	model: Model<Api>,
	options: AcpStreamOptions<D>,
): Promise<void> {
	const key = optionKey(adapter, model, options);
	if (session.appliedOptions === key) return;
	session.configOptions = await applyModelOptions(
		adapter,
		session.client,
		session.acpSessionId,
		session.configOptions ?? [],
		model,
		options,
	);
	session.appliedOptions = key;
}

/** Whether the transcript was rewound, compacted, or continued by another provider since the live session was last sent it. */
function transcriptDiverged(session: AgentSession, context: TranscriptContext, model: Model<Api>): boolean {
	if (session.messageCount === undefined) return false;
	if (context.messages.length < session.messageCount) return true;
	// Find the last message the session was sent by its timestamp, not by index: transient injected blocks (agentmemory
	// recall) are present in one request and gone from the next, which shifts indexes without changing the conversation.
	const boundary = context.messages.findIndex(
		(msg) => (msg as { readonly timestamp?: number }).timestamp === session.lastTimestamp,
	);
	if (boundary < 0) return true;
	// Messages inserted before the boundary mean the prefix was rewritten (a prepend/compaction), not a transient shift.
	if (boundary > session.messageCount - 1) return true;
	// The live session only knows the turns it was sent. An assistant message from another provider or API means a
	// different model answered in between (a mid-conversation model switch), which this session never saw.
	for (let index = boundary + 1; index < context.messages.length; index++) {
		const msg = context.messages[index] as
			| { readonly role?: unknown; readonly api?: unknown; readonly provider?: unknown }
			| undefined;
		if (msg?.role !== "assistant") continue;
		if (msg.api !== model.api || msg.provider !== model.provider) return true;
	}
	return false;
}

export function streamAcpBridged<D>(
	adapter: AcpAdapter<D>,
	model: Model<Api>,
	context: TranscriptContext,
	options: AcpStreamOptions<D>,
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
		/** A corrective prompt for the next prompt (a continuation after one that ended with only thoughts). */
		let pendingPrompt: string | undefined;
		/** The images sent with the prompt under way: a rejected image must not be resent on the next turn. */
		let promptImages: AcpImageBlock[] = [];
		let emptyRetries = 0;
		let transientRetries = 0;
		/** Tokens the agent reported as its current context (`usage_update.used`); what compaction measures. */
		let contextUsed: number | undefined;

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
			// A turn cut short: the next call starts fresh rather than resume a half-answered one.
			forgetSessionFiles(session);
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
				stream.push({
					type: "toolcall_delta",
					contentIndex: index,
					delta: JSON.stringify(call.args),
					partial: output,
				});
				stream.push({ type: "toolcall_end", contentIndex: index, toolCall, partial: output });
			}
			const est = synthesizeUsage("", textBuf, thoughtBuf);
			output.usage.output += est.outputTokens;
			output.usage.reasoning = (output.usage.reasoning ?? 0) + est.reasoningTokens;
			output.usage.totalTokens += est.totalTokens;
			// A parked turn books output only; the agent's own context size keeps compaction's measure honest.
			if (contextUsed !== undefined) output.usage.totalTokens = contextUsed;
			calculateCost(model, output.usage);
			output.stopReason = "toolUse";
			stream.push({ type: "done", reason: "toolUse", message: output });
			stream.end(output);
			armTtl(session);
		};

		// Text is held briefly when the provider has a transient startup error (agy's model catalog not loaded yet), so it
		// can be dropped and retried on a fresh session instead of reaching Pi Roam as an answer.
		const transientPolicy = adapter.transient;
		let pendingText = "";
		let transient = false;
		const noteTransient = (text: string) => {
			if (transientPolicy === undefined || transient || !transientPolicy.detect(text)) return;
			transient = true;
		};
		const flushText = () => {
			if (pendingText === "") return;
			const text = pendingText;
			pendingText = "";
			noteTransient(text);
			if (!transient) appendDelta("text", text);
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
			// A parked turn resumes by answering its call. If the transcript diverged since that prompt (a compaction, or
			// another model answering in between), the parked session never saw it: reopen with the full transcript.
			if (session?.started && transcriptDiverged(session, context, model)) {
				forgetSessionFiles(session);
				await closeSession(sessionId);
				session = undefined;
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
					// No result for any parked call: the park was lost. Start a fresh session.
					forgetSessionFiles(session);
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

			let saved: SavedSession | undefined;
			if (session === undefined && options.stateDir !== undefined) {
				const key = sessionKey(adapter.name, sessionId);
				const record = readSaved(options.stateDir, key);
				const last = context.messages[context.messages.length - 1] as { readonly role?: unknown } | undefined;
				// Only a new user turn goes on from a saved session: a parked tool loop keeps its session in memory.
				if (record !== undefined && last?.role === "user" && !divergedFromSaved(record, context, model))
					saved = record;
				else if (record !== undefined) void forgetSaved(options.stateDir, key).catch(() => {});
			}
			if (session === undefined) session = await openSession(adapter, sessionId, model, options, tools, saved);
			// Stopped while the agent was starting: nothing of it stays.
			if (options.signal?.aborted) {
				forgetSessionFiles(session);
				await closeSession(sessionId);
				finishAborted();
				return;
			}
			let active: AgentSession = session;
			active.tools = tools;

			for (;;) {
				if (options.signal?.aborted) {
					forgetSessionFiles(active);
					await closeSession(sessionId);
					finishAborted();
					return;
				}
				// A parked turn resumes the agent; a new user turn sends the new message (or the full transcript on a fresh session).
				if (active.turn?.done) active.turn = undefined;
				if (active.turn === undefined && active.started && transcriptDiverged(active, context, model)) {
					// Rewind, compaction or another model's turn: the live session's history no longer matches the transcript; start it anew.
					forgetSessionFiles(active);
					await closeSession(sessionId);
					active = await openSession(adapter, sessionId, model, options, tools);
					active.tools = tools;
				}
				if (active.turn === undefined) {
					await syncModelOptions(active, adapter, model, options);
					const fresh = !active.started;
					const toolsNote = pendingPrompt === undefined && tools.length > 0 ? adapter.toolsNote : "";
					const budget = {
						budgetBytes: adapter.promptBudgetBytes ?? PROMPT_BUDGET_BYTES,
						reserveBytes: Buffer.byteLength(toolsNote, "utf8"),
					};
					// A live or resumed session was sent everything up to `active.messageCount`: it gets every user message
					// since then, not just the trailing ones (a failed turn's message between them is not lost). Its images
					// travel beside the text: only the new turn's, never the history's.
					const since = active.messageCount ?? 0;
					let base: string;
					let images: AcpImageBlock[] = [];
					if (pendingPrompt !== undefined) {
						base = clipPromptText(pendingPrompt, { budgetBytes: adapter.promptBudgetBytes ?? PROMPT_BUDGET_BYTES });
					} else if (fresh) {
						base = buildPromptText(context, budget);
						images = currentInputImages(context);
					} else {
						const unsent = userTextSince(context, since);
						if (unsent !== undefined) {
							base = clipPromptText(unsent, budget);
							images = userImages(context, since);
						} else {
							base = clipPromptText(lastUserText(context) ?? buildPromptText(context, budget), budget);
							images = currentInputImages(context);
						}
					}
					promptImages = images;
					const text = `${base}${toolsNote}`;
					pendingPrompt = undefined;
					// A new prompt: its own usage estimate and its own native-tool refusal record (a parked turn keeps both).
					textBuf = "";
					thoughtBuf = "";
					contextUsed = undefined;
					active.refusedNative = false;
					active.started = true;
					const last = context.messages[context.messages.length - 1] as
						| { readonly timestamp?: number }
						| undefined;
					active.messageCount = context.messages.length;
					active.lastTimestamp = last?.timestamp;
					const turn: { promise: Promise<AcpPromptResult>; done: boolean } = {
						promise: active.client.prompt(active.acpSessionId, [{ type: "text", text }, ...images]),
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
					if (update === null) return;
					if (update.kind === "text") {
						if (transientPolicy === undefined) {
							appendDelta("text", update.delta);
						} else {
							pendingText += update.delta;
							noteTransient(pendingText);
							if (!transient && pendingText.length >= 120) flushText();
						}
					} else if (update.kind === "thought") appendDelta("thinking", update.delta);
					else if (update.kind === "usage") contextUsed = update.used;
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
				flushText();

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
					const quota = quotaMessage(adapter, error);
					const message = quota ?? (error instanceof Error ? error.message : String(error));
					// A prompt with images that failed (an image the agent rejected) must not resume the old session: the
					// next turn would resend that image with the same result. Forget it so the next turn starts fresh.
					if (quota === undefined && promptImages.length > 0) forgetSessionFiles(active);
					await closeSession(sessionId);
					finishError(redactText(message));
					return;
				}
				if (transient) {
					const policy = transientPolicy as NonNullable<typeof transientPolicy>;
					if (transientRetries >= policy.maxRetries) {
						// The provider's startup error persisted: report it, never nudge it.
						await closeSession(sessionId);
						finishError(policy.errorText);
						return;
					}
					transientRetries++;
					active.turn = undefined;
					await closeSession(sessionId);
					await abortablePause(policy.pauseMs, options.signal);
					if (options.signal?.aborted) {
						finishAborted();
						return;
					}
					// Drop what the failed startup attempt streamed (thoughts included): the retry starts clean.
					output.content.length = 0;
					activeKind = undefined;
					activeIndex = undefined;
					textBuf = "";
					thoughtBuf = "";
					pendingText = "";
					transient = false;
					contextUsed = undefined;

					// Continue with a fresh session for the same prompt.
					const freshTools = getCurrentTools(context.messages);
					active = await openSession(adapter, sessionId, model, options, freshTools);
					active.tools = freshTools;
					continue;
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
				// The agent's own context size is what compaction measures; the adapter's usage is what was billed.
				if (contextUsed !== undefined) output.usage.totalTokens = contextUsed;
				calculateCost(model, output.usage);
				const mapped = mapStopReason(result.stopReason, adapter.name);
				const answered = output.content.some(
					(block) => (block.type === "text" && block.text.trim() !== "") || block.type === "toolCall",
				);
				// A refused native tool can leave the prompt cancelled (Codex answers the only reject option with cancel) or
				// with only thoughts (Antigravity's cascade): continue the same session with a corrective prompt.
				const nativeCancelled =
					result.stopReason === "cancelled" && active.refusedNative === true && options.signal?.aborted !== true;
				if ((mapped.stopReason === "stop" && !answered) || (nativeCancelled && !answered)) {
					// The agent ended the prompt with only thoughts (for example after a refused native tool cancelled its
					// cascade): continue the same session with a corrective prompt before reporting a failure.
					const policy = adapter.emptyAnswer;
					if (emptyRetries < policy.maxRetries) {
						emptyRetries++;
						pendingPrompt = policy.nudge(active.refusedNative === true);
						active.refusedNative = false;
						continue;
					}
					finishError(policy.errorText);
					return;
				}
				output.stopReason = mapped.stopReason;
				if (mapped.errorMessage) output.errorMessage = mapped.errorMessage;
				if (mapped.stopReason === "aborted" || mapped.stopReason === "error") {
					stream.push({ type: "error", reason: mapped.stopReason, error: output });
				} else {
					// Remembered for a restarted worker: the next turn resumes this session instead of sending it all again.
					if (active.stateDir !== undefined && active.stateKey !== undefined && active.acpSessionId !== "") {
						await writeSaved(active.stateDir, active.stateKey, {
							acpSessionId: active.acpSessionId,
							cwd: active.cwd ?? "",
							messageCount: context.messages.length + 1,
							lastTimestamp: output.timestamp,
							updatedAt: Date.now(),
						}).catch(() => {});
					}
					stream.push({ type: "done", reason: mapped.stopReason, message: output });
					armTtl(active);
				}
				stream.end(output);
				return;
			}
		} catch (error) {
			const message = quotaMessage(adapter, error) ?? (error instanceof Error ? error.message : String(error));
			finishError(redactText(message));
		} finally {
			options.signal?.removeEventListener("abort", onAbort);
		}
	})();

	return stream;
}
