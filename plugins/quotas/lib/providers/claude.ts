// Claude quota: the Anthropic OAuth usage endpoint, read with the Claude Code login from ~/.claude/.credentials.json.
// The token is read-only: refreshing here would rotate Anthropic's refresh token and log Claude Code out, so an
// expired token degrades the card with an honest error instead.

import fs from "node:fs";
import path from "node:path";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

export interface ClaudeUsage {
	five_hour?: { utilization?: number; resets_at?: string | null };
	seven_day?: { utilization?: number; resets_at?: string | null };
}

interface ClaudeCreds {
	claudeAiOauth?: { accessToken?: string; expiresAt?: number };
}

function resetOf(raw: string | null | undefined): string | undefined {
	if (typeof raw !== "string" || raw === "") return undefined;
	const t = Date.parse(raw);
	if (!Number.isFinite(t)) return undefined;
	return new Date(t).toISOString();
}

export function mapClaudeUsage(u: ClaudeUsage): WindowQuota[] {
	const windows: WindowQuota[] = [];
	const session: WindowQuota = {
		label: "Session (5h)",
		percent: u.five_hour?.utilization ?? 0,
		unit: "%",
		period_seconds: 5 * 3600,
	};
	const sessionReset = resetOf(u.five_hour?.resets_at);
	if (sessionReset !== undefined) session.resets_at = sessionReset;
	windows.push(session);
	const weekly: WindowQuota = {
		label: "Weekly",
		percent: u.seven_day?.utilization ?? 0,
		unit: "%",
		period_seconds: 7 * 24 * 3600,
	};
	const weeklyReset = resetOf(u.seven_day?.resets_at);
	if (weeklyReset !== undefined) weekly.resets_at = weeklyReset;
	windows.push(weekly);
	return windows;
}

export function claudeToken(deps: { home: string; now?: () => number }): string {
	const credPath = path.join(deps.home, ".claude", ".credentials.json");
	let data: string;
	try {
		data = fs.readFileSync(credPath, "utf8");
	} catch (error) {
		throw new Error(`read claude creds: ${messageOf(error)}`);
	}
	let creds: ClaudeCreds;
	try {
		creds = JSON.parse(data) as ClaudeCreds;
	} catch (error) {
		throw new Error(`parse claude creds: ${messageOf(error)}`);
	}
	const token = creds.claudeAiOauth?.accessToken ?? "";
	if (token === "") throw new Error("no claude access token - open claude once to log in");
	const expiresAt = creds.claudeAiOauth?.expiresAt ?? 0;
	const now = (deps.now ?? Date.now)();
	if (!(now < expiresAt - 60_000)) throw new Error("claude token expired - open claude once to refresh it");
	return token;
}

export async function fetchClaudeQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = { id: "claude", name: "Claude", plan: "Pro", windows: [], updated_at: new Date().toISOString() };
	let token: string;
	try {
		token = claudeToken(deps);
	} catch (error) {
		q.error = messageOf(error);
		return q;
	}
	try {
		const res = await deps.get(CLAUDE_USAGE_URL, {
			Authorization: `Bearer ${token}`,
			Accept: "application/json",
			"anthropic-beta": "oauth-2025-04-20",
			"User-Agent": "claude-code/2.1.69",
		});
		if (res.status !== 200) {
			q.error = `HTTP ${res.status}`;
			return q;
		}
		q.windows = mapClaudeUsage(JSON.parse(res.body) as ClaudeUsage);
	} catch (error) {
		q.error = messageOf(error);
	}
	return q;
}
