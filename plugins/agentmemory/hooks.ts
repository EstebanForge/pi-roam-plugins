// The recall and observe hooks on a session's generation task: before each request with a new user message, search
// agentmemory for it and prepend the hits as a user message (no tool call needed); after a run answers, post the
// exchange back as an observation (queued and retried when the server is down).

import { GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { AgentMemorySettings } from "./config.ts";
import { callAgentMemory, flushObservations, formatSearchResults, getText, observe, type SmartSearchResult } from "./lib/client.ts";

/** The marker the injected recall block starts with, so it is never recalled as a user prompt. */
export const RECALL_PREFIX = "Relevant long-term memory from agentmemory:";

/** The session's working folder, for the observation's project field. */
async function projectFolder(harness: { readonly value: OpenHarness | undefined }, conversationId: string, context: never): Promise<string> {
	try {
		const open = harness.value;
		if (open === undefined) return "";
		const location = await open.location(conversationKey(conversationId as never), context);
		return location?.folder ?? "";
	} catch {
		return "";
	}
}

/** The recall block for `prompt`, or undefined when the search failed or found nothing. */
export async function recallBlock(prompt: string, limit: number): Promise<string | undefined> {
	const result = await callAgentMemory<{ results?: SmartSearchResult[] }>("search", { body: { query: prompt.slice(0, 2000), limit } });
	if (result === null) return undefined;
	void flushObservations();
	const results = result.results ?? [];
	if (results.length === 0) return undefined;
	return `${RECALL_PREFIX}\n${formatSearchResults(results, limit)}`;
}

/** Per-conversation recall cache: the block is reused for the whole run (also on tool-result requests) and a new user message starts a new search. */
const recallCache = new Map<string, { readonly prompt: string; readonly block: string | undefined }>();
const MAX_CACHED_CONVERSATIONS = 200;

export function agentMemoryHooks(settings: AgentMemorySettings, harness: { readonly value: OpenHarness | undefined }) {
	return [
		hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				if (!settings.autoRecall) return undefined;
				// The newest real user message (not an injected recall block): tool-result requests of the same run reuse
				// its block, inserted right after it so the prompt prefix stays stable for caching.
				let userIndex = -1;
				let prompt = "";
				for (let i = request.messages.length - 1; i >= 0; i--) {
					const message = request.messages[i];
					if (message?.role !== "user") continue;
					const text = getText(message.content).trim();
					if (text === "" || text.startsWith(RECALL_PREFIX)) continue;
					userIndex = i;
					prompt = text;
					break;
				}
				if (userIndex === -1) return undefined;
				const key = String(api.conversationId);
				let entry = recallCache.get(key);
				if (entry === undefined || entry.prompt !== prompt) {
					entry = { prompt, block: await recallBlock(prompt, settings.recallLimit) };
					recallCache.set(key, entry);
					if (recallCache.size > MAX_CACHED_CONVERSATIONS) {
						const oldest = recallCache.keys().next().value;
						if (oldest !== undefined) recallCache.delete(oldest);
					}
				}
				if (entry.block === undefined) return undefined;
				// Before the user message: a provider that sends only the last user message still sees the real prompt.
				const messages = [...request.messages.slice(0, userIndex), { role: "user" as const, content: entry.block, timestamp: Date.now() }, ...request.messages.slice(userIndex)];
				return { messages };
			},
			afterRun: async (run, api, context) => {
				if (!settings.observe) return undefined;
				const page = await api.entries({ minEntryId: run.first, maxEntryId: run.last, order: "ascending" }, 200, undefined, context);
				let prompt = "";
				let answer = "";
				for (const entry of page.items) {
					for (const message of entry.model ?? []) {
						if (message.role === "user") {
							const text = getText(message.content).trim();
							if (text !== "" && !text.startsWith(RECALL_PREFIX)) prompt = text;
						} else if (message.role === "assistant") {
							const text = getText(message.content).trim();
							if (text !== "") answer = text;
						}
					}
				}
				if (prompt === "" || answer === "") return undefined;
				const project = await projectFolder(harness, String(api.conversationId), context as never);
				const body = {
					hookType: "post_tool_use",
					sessionId: api.conversationId,
					project,
					cwd: project,
					timestamp: new Date().toISOString(),
					data: { tool_name: "conversation", tool_input: prompt.slice(0, 500), tool_output: answer.slice(0, 4000) },
				};
				void observe(body).catch(() => {});
				return undefined;
			},
		}),
	];
}
