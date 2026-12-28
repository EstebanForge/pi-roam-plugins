// MiniMax quota: the token plan remains endpoint with the MINIMAX_API_KEY (environment or the pi-couch keys file).
// minimax.io answers slower than the shared client budget from some networks, so this fetcher widens its own deadline.

import { readApiKey } from "../keys.ts";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const MINIMAX_REMAINS_URL = "https://www.minimax.io/v1/token_plan/remains";
const MINIMAX_TIMEOUT_MS = 30_000;

export interface MinimaxRemains {
	base_resp?: { status_code?: number; status_msg?: string };
	model_remains?: Array<{
		model_name?: string;
		current_interval_remaining_percent?: number;
		end_time?: number;
		weekly_end_time?: number;
		current_weekly_remaining_percent?: number;
	}>;
}

export function mapMinimaxRemains(u: MinimaxRemains): WindowQuota[] {
	const general = (u.model_remains ?? []).find((m) => m.model_name === "general");
	if (general === undefined) return [];
	const windows: WindowQuota[] = [];
	const interval: WindowQuota = {
		label: "Interval",
		percent: 100 - (general.current_interval_remaining_percent ?? 0),
		unit: "%",
	};
	if ((general.end_time ?? 0) > 0) interval.resets_at = new Date(general.end_time ?? 0).toISOString();
	windows.push(interval);
	const weekly: WindowQuota = {
		label: "Weekly",
		percent: 100 - (general.current_weekly_remaining_percent ?? 0),
		unit: "%",
		period_seconds: 7 * 24 * 3600,
	};
	if ((general.weekly_end_time ?? 0) > 0) weekly.resets_at = new Date(general.weekly_end_time ?? 0).toISOString();
	windows.push(weekly);
	return windows;
}

export async function fetchMinimaxQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = { id: "minimax", name: "MiniMax", plan: "Standard", windows: [], updated_at: new Date().toISOString() };
	const apiKey = readApiKey(deps.env, deps.home, ["MINIMAX_API_KEY"]);
	if (apiKey === "") {
		q.error = "no MINIMAX_API_KEY set";
		return q;
	}
	try {
		const res = await deps.get(
			MINIMAX_REMAINS_URL,
			{ Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
			MINIMAX_TIMEOUT_MS,
		);
		if (res.status !== 200) {
			q.error = `HTTP ${res.status}`;
			return q;
		}
		const u = JSON.parse(res.body) as MinimaxRemains;
		const code = u.base_resp?.status_code ?? 0;
		if (code !== 0) {
			q.error = u.base_resp?.status_msg || `minimax API error ${code}`;
			return q;
		}
		q.windows = mapMinimaxRemains(u);
	} catch (error) {
		const message = messageOf(error);
		q.error = /timed? ?out/i.test(message) ? "timed out" : message;
	}
	return q;
}
