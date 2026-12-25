// The startup index gate on the generation task: on the first request of a conversation for its working folder, the
// gate runs fire-and-forget (never awaited, never blocks the answer). A missing index is created only when autoIndex
// is on; an existing index is always kept fresh (sync on drift, rebuild on corruption, skip when another process
// holds the lock).

import { GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import type { CodeGraphSettings } from "./config.ts";
import { ensureCodeGraphIndexOnce, hasIndex, setLastIndexAction } from "./lib/codegraph.ts";

/** The working folder of `conversationId` when the session's tools run on this server machine. */
export async function serverFolder(
	harness: { readonly value: OpenHarness | undefined },
	conversationId: unknown,
	context: never,
): Promise<string | undefined> {
	try {
		const open = harness.value;
		if (open === undefined) return undefined;
		const location = await open.location(conversationKey(conversationId as never), context);
		if (location === undefined) return undefined;
		const env = await open.env(location, context);
		if (env === undefined) return undefined;
		const local = new NodeExecutionEnv({ cwd: "/" });
		if (env.id !== local.id) return undefined;
		return env.cwd;
	} catch {
		return undefined;
	}
}

export function codegraphHooks(settings: CodeGraphSettings, harness: { readonly value: OpenHarness | undefined }) {
	const ensured = new Set<string>();
	return [
		hook(GenerationTask, {
			beforeRequest: async (_request, api, context) => {
				const cwd = await serverFolder(harness, api.conversationId, context as never);
				if (cwd === undefined) return undefined;
				const key = `${String(api.conversationId)}:${cwd}`;
				if (ensured.has(key)) return undefined;
				ensured.add(key);
				if (ensured.size > 200) {
					const oldest = ensured.values().next().value;
					if (oldest !== undefined) ensured.delete(oldest);
				}
				void (async () => {
					if (!settings.autoIndex && !(await hasIndex(cwd))) return;
					const result = await ensureCodeGraphIndexOnce(cwd, { autoIndex: settings.autoIndex });
					setLastIndexAction({ ...result, source: "startup" });
					// Busy or unavailable: let a later request of this conversation try again.
					if (result.action === "busy" || result.action === "unavailable") ensured.delete(key);
				})().catch(() => {
					ensured.delete(key);
				});
				return undefined;
			},
		}),
	];
}
