// GitHub Copilot quota: the copilot_internal user endpoint, read with `gh auth token` or the Pi coding agent's
// github-copilot login (~/.pi/agent/auth.json).

import fs from "node:fs";
import path from "node:path";
import { execText } from "../exec.ts";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const COPILOT_USAGE_URL = "https://api.github.com/copilot_internal/user";

export interface CopilotUser {
	copilot_plan?: string;
	quota_reset_date_utc?: string;
	quota_snapshots?: {
		premium_interactions?: { percent_remaining?: number; remaining?: number; entitlement?: number };
		chat?: { percent_remaining?: number; unlimited?: boolean };
	};
}

export function mapCopilotUser(u: CopilotUser): { plan: string; windows: WindowQuota[] } {
	const plan = u.copilot_plan ? u.copilot_plan.slice(0, 1).toUpperCase() + u.copilot_plan.slice(1) : "Individual";
	const windows: WindowQuota[] = [];
	const resetMs = u.quota_reset_date_utc ? Date.parse(u.quota_reset_date_utc) : Number.NaN;
	const reset = Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : undefined;
	const prem = u.quota_snapshots?.premium_interactions;
	const entitlement = prem?.entitlement ?? 0;
	if (entitlement > 0) {
		const remaining = prem?.remaining ?? 0;
		const used = entitlement - remaining;
		const percent = 100 - (prem?.percent_remaining ?? 0);
		const window: WindowQuota = {
			label: "Premium requests remaining",
			percent,
			used,
			limit: entitlement,
			unit: "requests",
			period_seconds: 30 * 24 * 3600,
			remaining: `${remaining.toFixed(0)} / ${entitlement.toFixed(0)}`,
		};
		if (reset !== undefined) window.resets_at = reset;
		windows.push(window);
	}
	if (u.quota_snapshots?.chat?.unlimited === true) {
		windows.push({ label: "Chat", percent: 0, unit: "requests", remaining: "Unlimited" });
	}
	return { plan, windows };
}

async function copilotToken(deps: QuotaDeps): Promise<string> {
	try {
		const { stdout } = await execText("gh", ["auth", "token"], { timeoutMs: 15_000, env: deps.env as NodeJS.ProcessEnv });
		const token = stdout.trim();
		if (token !== "") return token;
	} catch {
		// Fall through to the Pi agent's login.
	}
	try {
		const raw = fs.readFileSync(path.join(deps.home, ".pi", "agent", "auth.json"), "utf8");
		const auth = JSON.parse(raw) as { "github-copilot"?: { refresh?: string; access?: string } };
		const entry = auth["github-copilot"];
		if (entry?.refresh) return entry.refresh;
		if (entry?.access) return entry.access;
	} catch {
		// No Pi agent login either.
	}
	return "";
}

export async function fetchCopilotQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = {
		id: "copilot",
		name: "GitHub Copilot",
		plan: "Individual",
		windows: [],
		updated_at: new Date().toISOString(),
	};
	const token = await copilotToken(deps);
	if (token === "") {
		q.error = "gh auth token or ~/.pi/agent/auth.json token unavailable";
		return q;
	}
	try {
		const res = await deps.get(COPILOT_USAGE_URL, {
			Authorization: `token ${token}`,
			Accept: "application/json",
			"User-Agent": "GitHubCopilotChat/0.22.4",
		});
		if (res.status !== 200) {
			q.error = `HTTP ${res.status}`;
			return q;
		}
		const mapped = mapCopilotUser(JSON.parse(res.body) as CopilotUser);
		q.plan = mapped.plan;
		q.windows = mapped.windows;
	} catch (error) {
		q.error = messageOf(error);
	}
	return q;
}
