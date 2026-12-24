import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { shellCommitDenyHook, stateFingerprint } from "../gate.ts";

describe("git-me gate hooks", () => {
	it("blocks shell git commit at the bash boundary and allows other commands", async () => {
		const hook = shellCommitDenyHook() as { handlers: { beforeTool: (call: unknown) => Promise<unknown> } };
		const blocked = (await hook.handlers.beforeTool({ name: "bash", arguments: { command: "git commit -m x" } })) as { block?: string } | undefined;
		assert.ok(typeof blocked?.block === "string" && blocked.block.includes("git_commit"));
		assert.equal(await hook.handlers.beforeTool({ name: "bash", arguments: { command: "git status" } }), undefined);
	});

	it("fingerprints staged content and branch state", () => {
		const dir = mkdtempSync(join(tmpdir(), "git-me-gate-"));
		execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
		execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: dir });
		execFileSync("git", ["config", "user.name", "T"], { cwd: dir });
		writeFileSync(join(dir, "a.txt"), "one\n");
		execFileSync("git", ["add", "a.txt"], { cwd: dir });
		const first = stateFingerprint("git_commit", {}, dir);
		assert.ok(first.startsWith("staged "));
		writeFileSync(join(dir, "b.txt"), "two\n");
		execFileSync("git", ["add", "b.txt"], { cwd: dir });
		const second = stateFingerprint("git_commit", {}, dir);
		assert.notEqual(first, second);
		const branch = stateFingerprint("git_pr_upsert", {}, dir);
		assert.equal(branch, "branch main");
	});
});
