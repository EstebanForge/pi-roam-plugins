// The four agentmemory tools, ported from pi-agentmemory: memory_health, memory_search, memory_save and
// memory_delete (gated by an approval request in gate.ts before it runs).

import { arr, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { baseUrl, type AgentMemorySettings } from "./config.ts";
import { callAgentMemory, formatSearchResults, getHealth, type SmartSearchResult } from "./lib/client.ts";
import { ensureServer, RETRY_HINT } from "./lib/server.ts";

export const TOOL_GUIDANCE = [
	"agentmemory gives cross-session memory.",
	"Use memory_search to recall past decisions, preferences, bugs, and workflows.",
	"Use memory_save for durable facts worth keeping beyond this session.",
	"memory_delete removes a memory, session or observations from agentmemory and always asks a person first; use it only when the person names the item in this turn.",
	"The server may be remote (AGENTMEMORY_URL). If unreachable, report it and continue; never install or start agentmemory locally unless its address points at this machine.",
].join(" ");

function textOut(text: string, details?: Record<string, unknown>) {
	return { output: [{ type: "text" as const, text }], ...(details === undefined ? {} : { details: details as never }) };
}

function sanitize(value: string): string {
	return value.replace(/[\r\n\t]/g, " ");
}

export function agentMemoryTools(settings: AgentMemorySettings) {
	const ensure = () => ensureServer({ baseUrl: baseUrl(), secret: process.env.AGENTMEMORY_SECRET, autostart: settings.autostart, npxFallback: settings.npxFallback });

	const memoryHealth = defineTool({
		name: "memory_health",
		direct: true,
		description: "Check whether the agentmemory server (this machine or a remote host, per AGENTMEMORY_URL) is reachable and healthy.",
		parameters: obj({}),
		execute: async () => {
			const health = await getHealth();
			if (!health) {
				return textOut(
					`agentmemory is unreachable at ${baseUrl()}. The server may run on another machine — do not install or start agentmemory here; check the network route or tell the human. ${RETRY_HINT}`,
					{ ok: false },
				);
			}
			const status = health.status || health.health?.status || "unknown";
			return textOut(`agentmemory status: ${status}${health.version ? ` (v${health.version})` : ""}`, { ...health, ok: true });
		},
	});

	const memorySearch = defineTool({
		name: "memory_search",
		direct: true,
		description: "Search agentmemory for past decisions, bugs, preferences, and project memory.",
		parameters: obj({
			query: str({ description: "What to search for in memory." }),
			limit: opt(str({ description: "Maximum results (1-10, default 5)." })),
		}),
		execute: async (args) => {
			const query = typeof args.query === "string" ? args.query : "";
			const requested = Number(args.limit ?? 5);
			const limit = Number.isFinite(requested) ? Math.min(10, Math.max(1, Math.round(requested))) : 5;
			const ensured = await ensure();
			if (!ensured.ok) return textOut(ensured.reason, { ok: false, query, results: [] });
			const result = await callAgentMemory<{ results?: SmartSearchResult[] }>("search", { body: { query, limit } });
			if (!result) return textOut(`Search failed. ${RETRY_HINT}`, { ok: false, query, results: [] });
			const results = result.results || [];
			return textOut(formatSearchResults(results, limit), { ok: true, query, results });
		},
	});

	const memorySave = defineTool({
		name: "memory_save",
		direct: true,
		description: "Save a durable fact, convention, workflow, preference, or bug fix into agentmemory.",
		parameters: obj({
			content: str({ description: "What should be remembered." }),
			type: opt(str({ description: "Memory type (default fact)." })),
		}),
		execute: async (args) => {
			const content = typeof args.content === "string" ? args.content : "";
			const type = typeof args.type === "string" && args.type !== "" ? args.type : "fact";
			const ensured = await ensure();
			if (!ensured.ok) return textOut(ensured.reason, { ok: false });
			const result = await callAgentMemory<Record<string, unknown>>("remember", { body: { content, type } });
			if (!result) return textOut(`Failed to save memory to agentmemory. ${RETRY_HINT}`, { ok: false });
			return textOut(`Saved memory (${type}): ${content}`, result);
		},
	});

	const memoryDelete = defineTool({
		name: "memory_delete",
		direct: true,
		description:
			"Permanently delete a memory, an entire session (and its observations), or specific observations. Requires a person's approval on a card before it runs: the call parks until they approve or decline. Use only for privacy removal or correcting wrong info.",
		parameters: obj({
			id: str({ description: "The ID to delete: a memoryId (kind=memory), a sessionId (kind=session), or an observation's sessionId (kind=observations)." }),
			kind: oneOf("memory", "session", "observations", {
				description: "What id refers to: a memory, a whole session, or observations within a session.",
			}),
			observationIds: opt(arr(str(), { description: "Required when kind=observations: the observation IDs within the session to delete." })),
			reason: opt(str({ description: "Short reason for the audit trail." })),
		}),
		execute: async (args) => {
			const id = typeof args.id === "string" ? args.id : "";
			const kind = args.kind;
			const observationIds = Array.isArray(args.observationIds) ? args.observationIds.map((v) => String(v)) : undefined;
			const reason = typeof args.reason === "string" ? args.reason : undefined;
			if (kind === "observations" && (observationIds === undefined || observationIds.length === 0)) {
				return textOut("kind=observations requires a non-empty observationIds list. Aborted before any deletion.", { ok: false, reason: "missing observationIds" });
			}
			const ensured = await ensure();
			if (!ensured.ok) return textOut(ensured.reason, { ok: false });
			const body: Record<string, unknown> = { reason: reason ?? "pi memory_delete" };
			if (kind === "memory") body.memoryId = id;
			else {
				body.sessionId = id;
				if (kind === "observations" && observationIds !== undefined && observationIds.length > 0) body.observationIds = observationIds;
			}
			const result = await callAgentMemory<{ deleted?: number; success?: boolean }>("forget", { body });
			if (!result) return textOut(`Forget call failed (engine unreachable or refused). ${RETRY_HINT}`, { ok: false });
			const removedCount = result.deleted ?? 0;
			const what = kind === "memory" ? "memory" : kind === "session" ? "session (record, summary, observations)" : `${observationIds?.length ?? 0} observation(s)`;
			const text =
				removedCount === 0
					? `Delete reported success but the engine removed 0 records for ${what}. The ID may not exist (upstream #833). Nothing was changed.`
					: `Deleted ${what} from agentmemory. Engine removed ${removedCount} record(s).`;
			return textOut(text, { ok: removedCount > 0, kind, id: sanitize(id), engine: result });
		},
	});

	return [memoryHealth, memorySearch, memorySave, memoryDelete];
}
