// Codex quota: the ChatGPT usage endpoint read with the Codex CLI login from ~/.codex/auth.json. The account id
// header is required for the plan's real windows (without it the endpoint answers the free-tier context).

import fs from "node:fs";
import path from "node:path";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";

export interface CodexUsage {
	plan_type?: string;
	rate_limit?: {
		primary_window?: { used_percent?: number; limit_window_seconds?: number; reset_after_seconds?: number };
		secondary_window?: { used_percent?: number; limit_window_seconds?: number; reset_after_seconds?: number };
	};
}

interface CodexAuth {
	access_token?: string;
	tokens?: { access_token?: string; account_id?: string };
}

function windowLabel(seconds: number, fallback: string): string {
	if (seconds >= 86_400 * 25) return "Monthly";
	if (seconds >= 86_400 * 7) return "Weekly";
	if (seconds >= 86_400) return "Daily";
	return fallback;
}

export function mapCodexUsage(u: CodexUsage, now = Date.now()): WindowQuota[] {
	const windows: WindowQuota[] = [];
	const primary = u.rate_limit?.primary_window ?? undefined;
	if (primary !== undefined && (primary.limit_window_seconds ?? 0) > 0) {
		const seconds = primary.limit_window_seconds ?? 0;
		windows.push({
			label: windowLabel(seconds, "Session"),
			percent: primary.used_percent ?? 0,
			unit: "%",
			resets_at: new Date(now + (primary.reset_after_seconds ?? 0) * 1000).toISOString(),
			period_seconds: seconds,
		});
	}
	const secondary = u.rate_limit?.secondary_window ?? undefined;
	if (secondary !== undefined && (secondary.limit_window_seconds ?? 0) > 0) {
		const seconds = secondary.limit_window_seconds ?? 0;
		windows.push({
			label: seconds >= 86_400 * 25 ? "Monthly" : "Weekly",
			percent: secondary.used_percent ?? 0,
			unit: "%",
			resets_at: new Date(now + (secondary.reset_after_seconds ?? 0) * 1000).toISOString(),
			period_seconds: seconds,
		});
	}
	return windows;
}

export async function fetchCodexQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = { id: "codex", name: "Codex", plan: "Plus", windows: [], updated_at: new Date().toISOString() };
	let auth: CodexAuth;
	try {
		auth = JSON.parse(fs.readFileSync(path.join(deps.home, ".codex", "auth.json"), "utf8")) as CodexAuth;
	} catch (error) {
		q.error = messageOf(error);
		return q;
	}
	const token = auth.tokens?.access_token || auth.access_token || "";
	if (token === "") {
		q.error = "no token found";
		return q;
	}
	const headers: Record<string, string> = {
		Authorization: `Bearer ${token}`,
		Accept: "application/json",
		"User-Agent": "codex-cli",
	};
	if (auth.tokens?.account_id) headers["chatgpt-account-id"] = auth.tokens.account_id;
	try {
		const res = await deps.get(CODEX_USAGE_URL, headers);
		if (res.status !== 200) {
			q.error = `HTTP ${res.status}`;
			return q;
		}
		const u = JSON.parse(res.body) as CodexUsage;
		if (u.plan_type) q.plan = u.plan_type;
		q.windows = mapCodexUsage(u);
	} catch (error) {
		q.error = messageOf(error);
	}
	return q;
}
