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
	return `${RECALL_PREFIX}\n${formatSearchResults(results)}`;
}

export function agentMemoryHooks(settings: AgentMemorySettings, harness: { readonly value: OpenHarness | undefined }) {
	return [
		hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				if (!settings.autoRecall) return undefined;
				const last = request.messages[request.messages.length - 1];
				if (last === undefined || last.role !== "user") return undefined;
				const prompt = getText(last.content).trim();
				if (prompt === "" || prompt.startsWith(RECALL_PREFIX)) return undefined;
				const block = await recallBlock(prompt, settings.recallLimit);
				if (block === undefined) return undefined;
				return { messages: [{ role: "user", content: block }, ...request.messages] };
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
				const project = await projectFolder(harness, api.conversationId, context as never);
				const body = {
					hookType: "post_tool_use",
					sessionId: api.conversationId,
					project,
					cwd: project,
					timestamp: new Date().toISOString(),
					data: { tool_name: "conversation", tool_input: prompt.slice(0, 500), tool_output: answer.slice(0, 4000) },
				};
				void observe(body);
				return undefined;
			},
		}),
	];
}
