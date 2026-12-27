import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	AGY_TIER_ORDER,
	AGY_TIER_RANK,
	agyTierFromLevel,
	isAgyEffortCapable,
	isHiddenAgyModel,
	nearestAgyTier,
	splitAgyTier,
} from "../index.ts";

describe("agy model grammar", () => {
	it("orders tiers low to xhigh", () => {
		assert.deepEqual(AGY_TIER_ORDER, ["low", "medium", "high", "xhigh"]);
		assert.ok(AGY_TIER_RANK.low < AGY_TIER_RANK.medium && AGY_TIER_RANK.medium < AGY_TIER_RANK.high && AGY_TIER_RANK.high < AGY_TIER_RANK.xhigh);
	});

	it("splits a tier suffix from a slug", () => {
		assert.deepEqual(splitAgyTier("gemini-3.6-flash-medium"), { base: "gemini-3.6-flash", tier: "medium" });
		assert.deepEqual(splitAgyTier("claude-sonnet-5-5-xhigh"), { base: "claude-sonnet-5-5", tier: "xhigh" });
		assert.equal(splitAgyTier("gpt-oss-120b"), undefined);
	});

	it("knows effort-capable families and hidden families", () => {
		assert.equal(isAgyEffortCapable("gemini-3.6-flash"), true);
		assert.equal(isAgyEffortCapable("claude-sonnet-5-5"), true);
		assert.equal(isAgyEffortCapable("gpt-oss-120b"), false);
		assert.equal(isHiddenAgyModel("gpt-oss-120b"), true);
		assert.equal(isHiddenAgyModel("gemini-3.6-flash-medium"), false);
	});

	it("maps pi thinking levels to a tier", () => {
		assert.equal(agyTierFromLevel("minimal"), "low");
		assert.equal(agyTierFromLevel("low"), "low");
		assert.equal(agyTierFromLevel("medium"), "medium");
		assert.equal(agyTierFromLevel("high"), "high");
		assert.equal(agyTierFromLevel("xhigh"), "high");
		assert.equal(agyTierFromLevel("max"), "high");
		assert.equal(agyTierFromLevel("bogus"), "low");
	});

	it("clamps to the nearest available tier, ties toward the higher tier", () => {
		assert.equal(nearestAgyTier(["low", "high"], "medium"), "high");
		assert.equal(nearestAgyTier(["low", "medium", "high"], "xhigh"), "high");
		assert.equal(nearestAgyTier(["low", "high"], "low"), "low");
		assert.equal(nearestAgyTier([], "medium"), "medium");
	});
});
