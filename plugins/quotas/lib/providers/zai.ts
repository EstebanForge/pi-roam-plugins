// Zai GLM quota: the Z.ai usage monitor endpoint with the ZAI_API_KEY (environment or the pi-couch keys file).

import { readApiKey } from "../keys.ts";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const ZAI_QUOTA_URL = "https://api.z.ai/api/monitor/usage/quota/limit";

export interface ZaiQuotaResponse {
	code?: number;
	msg?: string;
	data?: {
		level?: string;
		limits?: Array<{ type?: string; percentage?: number; remaining?: number; nextResetTime?: number }>;
	};
}

export function mapZaiQuota(u: ZaiQuotaResponse): { plan: string; windows: WindowQuota[] } {
	const level = u.data?.level ?? "";
	const plan = level ? level.slice(0, 1).toUpperCase() + level.slice(1) : "Pro";
	const limits = u.data?.limits ?? [];
	const windows: WindowQuota[] = [];
	// The tokens limit is the 5-hour session allowance, the one that runs out mid-session, so it reads first; the
	// web-search allowance sits below it.
	for (const tokensPass of [true, false]) {
		for (const l of limits) {
			const isTokens = l.type === "TOKENS_LIMIT";
			if (isTokens !== tokensPass) continue;
			const window: WindowQuota = {
				label: isTokens ? "Session remaining (5h)" : "Web searches remaining",
				percent: l.percentage ?? 0,
				unit: "%",
			};
			const reset = l.nextResetTime ?? 0;
			if (reset > 0) window.resets_at = new Date(reset).toISOString();
			if (isTokens) {
				window.period_seconds = 5 * 3600;
			} else if ((l.remaining ?? 0) > 0) {
				window.remaining = `${l.remaining} left`;
			}
			windows.push(window);
		}
	}
	return { plan, windows };
}

export async function fetchZaiQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = { id: "zai", name: "Zai GLM", plan: "Pro", windows: [], updated_at: new Date().toISOString() };
	const apiKey = readApiKey(deps.env, deps.home, ["ZAI_API_KEY"]);
	if (apiKey === "") {
		q.error = "no ZAI_API_KEY set";
		return q;
	}
	try {
		const res = await deps.get(ZAI_QUOTA_URL, {
			Authorization: `Bearer ${apiKey}`,
			Accept: "application/json",
		});
		if (res.status !== 200) {
			q.error = `HTTP ${res.status}`;
			return q;
		}
		const body = JSON.parse(res.body) as ZaiQuotaResponse;
		if ((body.code ?? 0) !== 0) {
			q.error = body.msg || `zai API error ${body.code}`;
			return q;
		}
		const mapped = mapZaiQuota(body);
		q.plan = mapped.plan;
		q.windows = mapped.windows;
	} catch (error) {
		q.error = messageOf(error);
	}
	return q;
}
