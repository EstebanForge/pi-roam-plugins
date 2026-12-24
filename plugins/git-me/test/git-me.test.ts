import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approved, questionFor, WRITE_TOOLS } from "../gate.ts";
import { parseGitLog } from "../lib/git.ts";
import { gitMeTools } from "../tools.ts";

describe("git-me tools", () => {
	it("registers the fifteen tools", () => {
		const names = gitMeTools({ value: undefined }).map((tool) => tool.name);
		assert.equal(names.length, 15);
		assert.ok(names.includes("git_commit"));
		assert.ok(names.includes("git_pr_comment_edit"));
		assert.ok(names.includes("git_issue_comment_edit"));
	});

	it("asks a person about the write tools, not the read tools", () => {
		assert.equal(questionFor("git_status", {}), undefined);
		assert.equal(WRITE_TOOLS.length, 10);
		const ask = questionFor("git_commit", { subject: "fix: thing", body: "why" });
		assert.equal(ask?.title, "Commit staged changes");
		assert.match(ask?.summary ?? "", /fix: thing/);
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
	});

	it("parses git log records", () => {
		const entries = parseGitLog("abc\u00012026-01-01\u0001Ann\u0001subject\u0001body\u0000");
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.hash, "abc");
	});
});
