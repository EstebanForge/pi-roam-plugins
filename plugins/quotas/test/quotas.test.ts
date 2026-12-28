import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeDragTargetIndex, ordersEqual, reorderItem } from "../lib/drag.ts";
import { paceTooltip, projectPace } from "../lib/pace.ts";
import { agyLabel, agyPeriod, agyResetTime, parseAgyCliQuota } from "../lib/providers/antigravity.ts";
import { mapClaudeUsage } from "../lib/providers/claude.ts";
import { mapCodexUsage } from "../lib/providers/codex.ts";
import { mapCopilotUser } from "../lib/providers/copilot.ts";
import {
	fireworksCurrentPlan,
	fireworksMapUsage,
	parseNexusUserName,
	validFireworksKey,
} from "../lib/providers/fireworks.ts";
import { mapMinimaxRemains } from "../lib/providers/minimax.ts";
import { mapZaiQuota } from "../lib/providers/zai.ts";
import { QuotaService, QUOTA_TTL_MS } from "../lib/service.ts";
import { applySettings, cleanEnabled, cleanOrder, DEFAULT_SETTINGS, unknownIds } from "../lib/settings.ts";
import { hasReset, relTime, untilTime } from "../lib/time.ts";
import type { ProviderQuota } from "../lib/types.ts";

describe("quotas settings", () => {
	it("defaults to all off in canonical order and cleans unknown or duplicate ids", () => {
		assert.deepEqual(DEFAULT_SETTINGS.enabled, []);
		assert.deepEqual(cleanEnabled(["zai", "claude", "zai", "nope"]), ["claude", "zai"]);
		assert.deepEqual(cleanOrder(["minimax", "claude", "minimax", "nope"]), [
			"minimax",
			"claude",
			"codex",
			"copilot",
			"antigravity",
			"zai",
			"fireworks",
		]);
		assert.deepEqual(unknownIds(["claude", "ghost"], ["order-x"]), ["ghost", "order-x"]);
	});

	it("applies a partial change and keeps the other field", () => {
		const current = { enabled: ["claude"], order: ["claude", "codex"] };
		const next = applySettings(current, { enabled: ["zai"] });
		assert.deepEqual(next.enabled, ["zai"]);
		assert.deepEqual(next.order, cleanOrder(["claude", "codex"]));
		const moved = applySettings(current, { order: ["codex", "claude"] });
		assert.deepEqual(moved.enabled, ["claude"]);
		assert.equal(moved.order[0], "codex");
	});
});

describe("quota providers", () => {
	it("maps Claude usage windows and tolerates idle windows without a reset", () => {
		const windows = mapClaudeUsage({
			five_hour: { utilization: 42, resets_at: "2026-12-27T20:00:00Z" },
			seven_day: { utilization: 10, resets_at: null },
		});
		assert.equal(windows[0]?.label, "Session (5h)");
		assert.equal(windows[0]?.percent, 42);
		assert.equal(windows[0]?.resets_at, "2026-12-27T20:00:00.000Z");
		assert.equal(windows[0]?.period_seconds, 5 * 3600);
		assert.equal(windows[1]?.label, "Weekly");
		assert.equal(windows[1]?.resets_at, undefined);
	});

	it("maps Codex windows with labels from their length", () => {
		const now = Date.parse("2026-12-27T12:00:00Z");
		const windows = mapCodexUsage(
			{
				rate_limit: {
					primary_window: { used_percent: 25, limit_window_seconds: 5 * 3600, reset_after_seconds: 3600 },
					secondary_window: { used_percent: 60, limit_window_seconds: 7 * 24 * 3600, reset_after_seconds: 7200 },
				},
			},
			now,
		);
		assert.equal(windows[0]?.label, "Session");
		assert.equal(windows[0]?.resets_at, "2026-12-27T13:00:00.000Z");
		assert.equal(windows[1]?.label, "Weekly");
		assert.equal(windows[1]?.percent, 60);
	});

	it("maps Copilot premium and unlimited chat windows", () => {
		const mapped = mapCopilotUser({
			copilot_plan: "pro",
			quota_reset_date_utc: "2027-01-01T00:00:00Z",
			quota_snapshots: {
				premium_interactions: { percent_remaining: 70, remaining: 210, entitlement: 300 },
				chat: { unlimited: true },
			},
		});
		assert.equal(mapped.plan, "Pro");
		assert.equal(mapped.windows[0]?.label, "Premium requests remaining");
		assert.equal(mapped.windows[0]?.percent, 30);
		assert.equal(mapped.windows[0]?.remaining, "210 / 300");
		assert.equal(mapped.windows[0]?.resets_at, "2027-01-01T00:00:00.000Z");
		assert.equal(mapped.windows[1]?.remaining, "Unlimited");
	});

	it("parses agy's quota table and treats the Unix epoch as no reset", () => {
		const raw = JSON.stringify({
			status: "ok",
			response: [
				"Gemini Models\tFive Hour\t82%\t2026-12-27 18:00 -03:00",
				"Gemini Models\tWeekly\t55%\t1970-01-01 00:00 +00:00",
				"Claude and GPT models\tFive Hour\t100%\t2026-12-27T19:30:00Z",
				"",
			].join("\n"),
		});
		const windows = parseAgyCliQuota(raw);
		assert.equal(windows?.length, 3);
		assert.equal(windows?.[0]?.label, "Gemini 5h");
		assert.equal(windows?.[0]?.percent, 18);
		assert.equal(windows?.[0]?.period_seconds, 5 * 3600);
		assert.equal(windows?.[0]?.resets_at, "2026-12-27T21:00:00.000Z");
		assert.equal(windows?.[1]?.label, "Gemini weekly");
		assert.equal(windows?.[1]?.resets_at, undefined);
		assert.equal(windows?.[2]?.label, "Claude/GPT 5h");
		assert.equal(windows?.[2]?.percent, 0);
		assert.equal(parseAgyCliQuota("not json"), undefined);
		assert.equal(agyLabel("Gemini Models", "Weekly"), "Gemini weekly");
		assert.equal(agyPeriod("Weekly"), 7 * 24 * 3600);
		assert.equal(agyResetTime("1970-01-01T00:00:00Z"), undefined);
	});

	it("maps Zai and MiniMax windows", () => {
		const zai = mapZaiQuota({
			data: {
				level: "pro",
				limits: [
					{ type: "TIME_LIMIT", percentage: 10, remaining: 5, nextResetTime: 1_800_000_000_000 },
					{ type: "TOKENS_LIMIT", percentage: 40, nextResetTime: 1_800_000_000_000 },
				],
			},
		});
		assert.equal(zai.plan, "Pro");
		assert.equal(zai.windows[0]?.label, "Session remaining (5h)");
		assert.equal(zai.windows[1]?.label, "Web searches remaining");
		assert.equal(zai.windows[1]?.remaining, "5 left");
		const minimax = mapMinimaxRemains({
			model_remains: [
				{ model_name: "video", current_interval_remaining_percent: 1 },
				{
					model_name: "general",
					current_interval_remaining_percent: 65,
					end_time: 1_800_000_000_000,
					current_weekly_remaining_percent: 20,
					weekly_end_time: 1_800_500_000_000,
				},
			],
		});
		assert.equal(minimax.length, 2);
		assert.equal(minimax[0]?.percent, 35);
		assert.equal(minimax[1]?.percent, 80);
	});

	it("maps Fireworks plans, usage windows and credentials", () => {
		assert.deepEqual(fireworksCurrentPlan(JSON.stringify({ nexusPlans: [{ tier: "PRO", state: "ACTIVE" }] })), {
			plan: "Nexus Pro",
			enterprise: false,
		});
		assert.equal(
			fireworksCurrentPlan(JSON.stringify({ nexusPlans: [{ tier: "ENTERPRISE", state: "ACTIVE" }] })).enterprise,
			true,
		);
		assert.throws(() => fireworksCurrentPlan(JSON.stringify({ nexusPlans: [] })), /no active Fireworks Nexus plan/);
		const windows = fireworksMapUsage(
			JSON.stringify({
				rollingWindow: {
					usedPercent: 30,
					startTime: "2026-12-27T08:00:00Z",
					endTime: "2026-12-27T13:00:00Z",
				},
				monthly: { usedPercent: 120, startTime: "", endTime: "" },
			}),
		);
		assert.equal(windows[0]?.label, "Session (5h)");
		assert.equal(windows[0]?.percent, 30);
		assert.equal(windows[0]?.period_seconds, 5 * 3600);
		assert.equal(windows[0]?.resets_at, "2026-12-27T13:00:00.000Z");
		assert.equal(windows[1]?.percent, 100);
		assert.deepEqual(parseNexusUserName("accounts/acct-1/users/user_2"), { accountId: "acct-1", userId: "user_2" });
		assert.equal(parseNexusUserName("accounts/a/b/users/c"), undefined);
		assert.equal(validFireworksKey("short"), undefined);
		assert.equal(validFireworksKey("fw_1234567890abcdef"), "fw_1234567890abcdef");
	});
});

describe("pace, time and drag helpers", () => {
	it("projects pace and reports run-out or spare margin", () => {
		const now = Date.parse("2026-12-27T10:00:00Z");
		// 5h window ending at 15:00: 2h elapsed of 5h (40%), 20% used -> 50% at reset: healthy.
		const healthy = projectPace(
			{ percent: 20, period_seconds: 5 * 3600, resets_at: "2026-12-27T13:00:00Z" },
			now,
		);
		assert.equal(healthy.severity, "healthy");
		assert.match(paceTooltip(healthy) ?? "", /left at reset/);
		// 36% used at 40% elapsed -> 90% at reset: close.
		const close = projectPace({ percent: 36, period_seconds: 5 * 3600, resets_at: "2026-12-27T13:00:00Z" }, now);
		assert.equal(close.severity, "close");
		// 48% used -> 120% at reset: running out.
		const running = projectPace({ percent: 48, period_seconds: 5 * 3600, resets_at: "2026-12-27T13:00:00Z" }, now);
		assert.equal(running.severity, "runningOut");
		assert.ok(running.runOutAt !== null);
		assert.equal(projectPace({ percent: 100, period_seconds: 5 * 3600 }, now).severity, "spent");
		// No period or no reset: level.
		assert.equal(projectPace({ percent: 50 }, now).severity, "level");
	});

	it("formats elapsed and countdown times and rejects zero reset times", () => {
		const now = Date.parse("2026-12-27T12:00:00Z");
		assert.equal(relTime("2026-12-27T11:55:00Z", now), "5m");
		assert.equal(relTime("2026-12-27T10:00:00Z", now), "2h");
		assert.equal(untilTime("2026-12-27T12:45:00Z", now), "in 45m");
		assert.equal(untilTime("2026-12-27T11:00:00Z", now), "now");
		assert.equal(hasReset("0001-01-01T00:00:00Z"), false);
		assert.equal(hasReset("2026-12-27T12:45:00Z"), true);
	});

	it("computes drag targets and reorders provider ids", () => {
		assert.equal(
			computeDragTargetIndex({ clientY: 65, startY: 10, startIndex: 0, rowHeight: 50, slotCenters: [10, 60, 110], itemCount: 3 }),
			1,
		);
		assert.deepEqual(reorderItem(["a", "b", "c"], "c", 0), ["c", "a", "b"]);
		assert.deepEqual(reorderItem(["a", "b", "c"], "a", 2), ["b", "c", "a"]);
		assert.equal(ordersEqual(["a", "b"], ["a", "b"]), true);
		assert.equal(ordersEqual(["a", "b"], ["b", "a"]), false);
	});
});

describe("quota service", () => {
	function quota(id: string): ProviderQuota {
		return { id, name: id, plan: "Pro", windows: [], updated_at: "2026-12-27T12:00:00Z" };
	}

	it("fetches only the enabled providers and serves a fresh cache without refetching", async () => {
		let now = 1_000_000;
		const calls: string[] = [];
		const service = new QuotaService({
			now: () => now,
			deps: { home: "", env: {}, get: async () => ({ status: 200, body: "{}" }) },
			fetchers: {
				claude: async () => {
					calls.push("claude");
					return quota("claude");
				},
				codex: async () => {
					calls.push("codex");
					return quota("codex");
				},
			},
		});
		const first = await service.get(["claude"]);
		assert.deepEqual(calls, ["claude"]);
		assert.equal(first.providers.length, 1);
		assert.equal(first.refreshing, undefined);
		const second = await service.get(["claude"]);
		assert.deepEqual(calls, ["claude"]);
		assert.equal(second.updated_at, first.updated_at);
	});

	it("serves a stale snapshot with refreshing and revalidates once in the background", async () => {
		let now = 1_000_000;
		let fetches = 0;
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const service = new QuotaService({
			now: () => now,
			deps: { home: "", env: {}, get: async () => ({ status: 200, body: "{}" }) },
			fetchers: {
				claude: async () => {
					fetches++;
					if (fetches === 2) await gate;
					return { ...quota("claude"), plan: `Pro-${fetches}` };
				},
			},
		});
		await service.get(["claude"]);
		now += QUOTA_TTL_MS + 1;
		const stale = await service.get(["claude"]);
		assert.equal(stale.refreshing, true);
		assert.equal(stale.providers[0]?.plan, "Pro-1");
		const staleAgain = await service.get(["claude"]);
		assert.equal(staleAgain.refreshing, true);
		assert.equal(fetches, 2);
		release?.();
		await new Promise((resolve) => setTimeout(resolve, 10));
		const fresh = await service.get(["claude"]);
		assert.equal(fresh.refreshing, undefined);
		assert.equal(fresh.providers[0]?.plan, "Pro-2");
	});

	it("captures a provider failure on its card and fetches a new provider set", async () => {
		const service = new QuotaService({
			now: () => 1_000_000,
			deps: { home: "", env: {}, get: async () => ({ status: 200, body: "{}" }) },
			fetchers: {
				claude: async () => {
					throw new Error("boom");
				},
				zai: async () => quota("zai"),
			},
		});
		const snap = await service.get(["claude"]);
		assert.equal(snap.providers[0]?.error, "boom");
		const next = await service.get(["zai"]);
		assert.equal(next.providers.length, 1);
		assert.equal(next.providers[0]?.id, "zai");
	});
});
