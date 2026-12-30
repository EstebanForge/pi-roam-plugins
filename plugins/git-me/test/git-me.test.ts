import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { pluginFacet } from "@earendil-works/pi-roam/v1/testing";
import { applyEdit, approved, decisionOf, questionFor, WRITE_TOOLS } from "../gate.ts";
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
		assert.match(ask?.draft ?? "", /fix: thing/);
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
	});

	it("parses git log records", () => {
		const entries = parseGitLog("abc\u00012026-01-01\u0001Ann\u0001subject\u0001body\u0000");
		assert.equal(entries.length, 1);
		assert.equal(entries[0]?.hash, "abc");
	});
});

describe("approval drafts", () => {
	it("offers the commit message for editing and writes the edit back into subject and body", () => {
		const question = questionFor("git_commit", { subject: "fix: thing", body: "why" });
		assert.equal(question?.draft, "fix: thing\n\nwhy");
		assert.equal(question?.field, "commit");
		assert.deepEqual(applyEdit(question!, { subject: "fix: thing", body: "why" }, "fix: better\n\nnew body"), {
			subject: "fix: better",
			body: "new body",
		});
		assert.deepEqual(applyEdit(question!, { subject: "a" }, "only subject"), { subject: "only subject", body: "" });
	});

	it("offers the PR title and body for editing", () => {
		const question = questionFor("git_pr_upsert", { title: "Add x", body: "Details" });
		assert.equal(question?.draft, "Add x\n\nDetails");
		assert.deepEqual(applyEdit(question!, { title: "Add x", body: "Details" }, "New title\n\nNew body"), {
			title: "New title",
			body: "New body",
		});
	});

	it("offers comment bodies for editing", () => {
		const question = questionFor("git_pr_comment", { pr: 12, body: "LGTM" });
		assert.equal(question?.draft, "LGTM");
		assert.equal(question?.field, "body");
		assert.deepEqual(applyEdit(question!, { pr: 12, body: "LGTM" }, "LGTM, one nit"), { pr: 12, body: "LGTM, one nit" });
		assert.equal(decisionOf({ status: "resolved", result: { allow: true, text: "edited" } }).text, "edited");
	});
});

describe("plugin facets", () => {
	it("builds its server and worker facets as production does", async () => {
		const dir = fileURLToPath(new URL("../", import.meta.url));
		await pluginFacet(dir, "server", BACKGROUND_CONTEXT);
		await pluginFacet(dir, "worker", BACKGROUND_CONTEXT);
	});
});
