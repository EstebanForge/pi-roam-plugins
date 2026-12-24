import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { approved, questionFor, WRITE_TOOLS } from "../gate.ts";
import { atlassianTools, enabledTools, groupOf } from "../tools.ts";

describe("atlassian tools", () => {
	it("registers the Jira and Confluence tools", () => {
		const names = atlassianTools().map((tool) => tool.name);
		assert.ok(names.length >= 50, `expected 50+ tools, got ${names.length}`);
		assert.ok(names.includes("jira_get_issue"));
		assert.ok(names.includes("confluence_get_page"));
		assert.ok(names.includes("story_context"));
	});

	it("asks a person about the write tools, not the read tools", () => {
		assert.equal(questionFor("jira_get_issue", {}), undefined);
		assert.equal(questionFor("confluence_get_page", {}), undefined);
		assert.equal(questionFor("jira_create_issue", { fields: { summary: "x" } })?.title, "jira create issue");
		assert.ok(WRITE_TOOLS.includes("confluence_update_page"));
		assert.equal(approved({ status: "resolved", result: { allow: true } }), true);
		assert.equal(approved({ status: "resolved", result: { allow: false } }), false);
	});

	it("explains missing credentials", async () => {
		const saved = {
			base: process.env.ATLASSIAN_BASE_URL,
			domain: process.env.ATLASSIAN_DOMAIN,
			email: process.env.ATLASSIAN_EMAIL,
			token: process.env.ATLASSIAN_API_TOKEN,
		};
		delete process.env.ATLASSIAN_BASE_URL;
		delete process.env.ATLASSIAN_DOMAIN;
		delete process.env.ATLASSIAN_EMAIL;
		delete process.env.ATLASSIAN_API_TOKEN;
		try {
			const tool = atlassianTools().find((t) => t.name === "jira_list_projects");
			await assert.rejects(
				() => tool?.execute({}, {} as never, { abortSignal: undefined } as never) ?? Promise.resolve(),
				/ATLASSIAN_BASE_URL/,
			);
		} finally {
			for (const [key, value] of Object.entries({
				ATLASSIAN_BASE_URL: saved.base,
				ATLASSIAN_DOMAIN: saved.domain,
				ATLASSIAN_EMAIL: saved.email,
				ATLASSIAN_API_TOKEN: saved.token,
			})) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});
});

describe("atlassian tool groups", () => {
	it("assigns each tool to its group", () => {
		assert.equal(groupOf("jira_create_issue"), "jira");
		assert.equal(groupOf("jira_issue"), "jira");
		assert.equal(groupOf("story_context"), "jira");
		assert.equal(groupOf("jira_create_board"), "jiraSoftware");
		assert.equal(groupOf("jira_get_sprint_issues"), "jiraSoftware");
		assert.equal(groupOf("confluence_get_page"), "confluence");
		assert.equal(groupOf("confluence_search"), "confluence");
	});

	it("turns a group's tools off", () => {
		const confluenceOnly = enabledTools({ jira: false, jiraSoftware: false, confluence: true }).map((tool) => tool.name);
		assert.ok(confluenceOnly.length > 0);
		assert.ok(confluenceOnly.every((name) => name.startsWith("confluence_")));
		const noJiraSoftware = enabledTools({ jira: true, jiraSoftware: false, confluence: true }).map((tool) => tool.name);
		assert.ok(noJiraSoftware.includes("jira_create_issue"));
		assert.ok(!noJiraSoftware.includes("jira_create_board"));
		const all = enabledTools({ jira: true, jiraSoftware: true, confluence: true }).map((tool) => tool.name);
		assert.equal(all.length, atlassianTools().length);
	});
});

describe("atlassian approval question", () => {
	it("keeps the whole summary for the gate to size-check instead of slicing it", async () => {
		const { questionFor, MAX_SUMMARY_CHARS } = await import("../gate.ts");
		const big = questionFor("confluence_create_page", { title: "t", body: "x".repeat(25_000) });
		assert.ok((big?.summary.length ?? 0) > MAX_SUMMARY_CHARS);
	});
});
