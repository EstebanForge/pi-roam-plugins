// The agentmemory REST client, ported from pi-agentmemory: one call helper over fetch with bounded timeouts, the
// health classifier, search result formatting, and the outage queue that retries failed observe posts oldest-first.

import { CALL_TIMEOUT_MS, PROBE_TIMEOUT_MS, baseUrl, normalizeBaseUrl, secret } from "../config.ts";
import { guardPlaintextBearerAuth } from "./security.ts";

export type SmartSearchResult = {
	title?: string;
	narrative?: string;
	type?: string;
	combinedScore?: number;
	score?: number;
	observation?: { title?: string; narrative?: string; type?: string };
};

export type HealthResponse = {
	status?: string;
	service?: string;
	version?: string;
	health?: { status?: string; notes?: string[] };
};

export type HealthClass = "healthy" | "degraded" | "unhealthy" | "unknown";

/** `degraded` and `critical` are operational (reads and writes work), just not pristine. */
export function classifyHealth(health: HealthResponse | null): HealthClass {
	if (!health) return "unhealthy";
	const status = health.status || health.health?.status;
	if (status === "healthy") return "healthy";
	if (status === "degraded" || status === "critical") return "degraded";
	if (status === "unhealthy") return "unhealthy";
	return "unknown";
}

type TextBlock = { type?: string; text?: string };

export function getText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.flatMap((part) => {
			if (!part || typeof part !== "object") return [] as string[];
			const block = part as TextBlock;
			if (block.type === "text" && typeof block.text === "string") return [block.text];
			return [] as string[];
		})
		.join("\n")
		.trim();
}

export function formatSearchResults(results: readonly SmartSearchResult[], limit = 5): string {
	if (results.length === 0) return "No relevant memories found.";
	return results
		.slice(0, Math.max(1, limit))
		.map((result, index) => {
			const obs = result.observation ?? result;
			const title = obs.title?.trim() || `Memory ${index + 1}`;
			const narrative = obs.narrative?.trim() || "";
			const type = obs.type?.trim() || "memory";
			const score = result.combinedScore ?? result.score;
			const scoreText = typeof score === "number" ? ` [score=${score.toFixed(3)}]` : "";
			return `- ${title} (${type})${scoreText}${narrative ? `: ${narrative}` : ""}`;
		})
		.join("\n");
}

export async function callAgentMemory<T>(
	pathname: string,
	options?: { method?: "GET" | "POST"; body?: unknown; baseUrl?: string },
): Promise<T | null> {
	const url = normalizeBaseUrl(options?.baseUrl || baseUrl());
	const method = options?.method || "POST";
	const target = `${url}/agentmemory/${pathname.replace(/^\/+/, "")}`;
	const headers: Record<string, string> = {};
	const token = secret();
	if (options?.body !== undefined) headers["Content-Type"] = "application/json";
	if (token) headers.Authorization = `Bearer ${token}`;
	try {
		// The plaintext guard throws when AGENTMEMORY_REQUIRE_HTTPS=1: inside the try so callers get null, not a throw.
		guardPlaintextBearerAuth(url, token);
		const response = await fetch(target, {
			method,
			headers,
			signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
			body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
		});
		if (!response.ok) return null;
		return (await response.json()) as T;
	} catch {
		return null;
	}
}

export async function livezOk(url: string): Promise<boolean> {
	try {
		const res = await fetch(`${url}/agentmemory/livez`, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
		return res.ok;
	} catch {
		return false;
	}
}

export async function getHealth(): Promise<HealthResponse | null> {
	return await callAgentMemory<HealthResponse>("health", { method: "GET" });
}

// Observations that could not be posted during a server outage. Flushed oldest-first on the next successful API
// call. In-memory only and capped: a long outage drops the oldest first.
const MAX_PENDING_OBSERVATIONS = 50;
const pendingObservations: unknown[] = [];
let flushingObservations = false;

export function enqueueObservation(body: unknown): void {
	pendingObservations.push(body);
	if (pendingObservations.length > MAX_PENDING_OBSERVATIONS) pendingObservations.shift();
}

export function pendingObservationCount(): number {
	return pendingObservations.length;
}

/** Post one observation; on failure queue it. A success also drains the outage backlog. */
export async function observe(body: unknown): Promise<boolean> {
	const posted = await callAgentMemory("observe", { body });
	if (posted === null) {
		enqueueObservation(body);
		return false;
	}
	void flushObservations();
	return true;
}

/** Single-flight flush: a failed post rotates to the tail and the flush stops, so a poison item cannot head-block. */
export async function flushObservations(): Promise<void> {
	if (flushingObservations) return;
	flushingObservations = true;
	try {
		while (pendingObservations.length > 0) {
			const body = pendingObservations[0];
			const posted = await callAgentMemory("observe", { body });
			const at = pendingObservations.indexOf(body);
			if (at === -1) continue;
			pendingObservations.splice(at, 1);
			if (posted === null) {
				pendingObservations.push(body);
				return;
			}
		}
	} finally {
		flushingObservations = false;
	}
}
