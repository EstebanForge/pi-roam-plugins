import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULTS, parseModel } from "../config.ts";
import { nameFromFirstMessage, sanitizeName, systemPromptFor, truncateToMax, userPromptFor } from "../lib/naming.ts";
import { nameCommandOfMessage, parseNameCommand } from "../lib/session.ts";
import { personSaid, standaloneCommand } from "../task.ts";

describe("session-auto-name", () => {
	it("computes Pi Roam's mechanical first-message name", () => {
		assert.equal(nameFromFirstMessage("  Fix   the\nlogin bug  "), "Fix the login bug");
		const long = "a".repeat(150);
		assert.equal(nameFromFirstMessage(long).length, 100);
		// A high surrogate at the cut boundary is dropped, never split.
		const emoji = `${"a".repeat(99)}😀tail`;
		const cut = nameFromFirstMessage(emoji);
		assert.equal(cut.length, 99);
		assert.equal(/[\uD800-\uDBFF]$/.test(cut), false);
	});

	it("sanitizes generated names per style", () => {
		assert.equal(sanitizeName('  "Fix login redirect"  ', "natural", 100), "Fix login redirect");
		assert.equal(sanitizeName("Session name: Fix login.", "natural", 100), "Fix login");
		assert.equal(sanitizeName("```\nFix login\n```", "natural", 100), "Fix login");
		assert.equal(sanitizeName("**Fix login**", "natural", 100), "Fix login");
		assert.equal(sanitizeName("Fix Login Redirect!", "slug", 100), "fix-login-redirect");
		assert.equal(sanitizeName("Fix login｜pi-roam-plugins", "topic-project", 100), "Fix login｜pi-roam-plugins");
		assert.equal(sanitizeName("   \n  ", "natural", 100), undefined);
		assert.equal(sanitizeName("x".repeat(300), "natural", 40)?.length, 40);
		assert.equal(sanitizeName("Fix\u202E login", "natural", 100), "Fix login");
		assert.equal(truncateToMax("abc", 5), "abc");
	});

	it("builds prompts with the language and the conversation excerpt", () => {
		const system = systemPromptFor("natural", 60, "es");
		assert.ok(system.includes("60") && system.includes("es"));
		assert.ok(systemPromptFor("slug", 30, "en").includes("kebab-case"));
		assert.ok(systemPromptFor("topic-project", 80, "en", "app").includes('project name "app"'));
		assert.equal(systemPromptFor("topic-project", 80, "en"), systemPromptFor("natural", 80, "en"));
		const user = userPromptFor({ firstUser: "Fix the login redirect", assistant: "Done, changed the route", projectName: "app" });
		assert.ok(user.includes("Project: app"));
		assert.ok(user.includes("First user message:\nFix the login redirect"));
		assert.ok(user.includes("First assistant reply:\nDone, changed the route"));
		const inputOnly = userPromptFor({ firstUser: "Only the prompt" });
		assert.equal(inputOnly.includes("First assistant reply"), false);
	});

	it("takes person messages and skips plugin inputs, recall blocks and /name", () => {
		const person = { kind: "pi.harness.input", data: { author: { kind: "person", person: "p1", name: "Esteban" } } };
		const plugin = { kind: "pi.harness.input", data: { author: { kind: "plugin", plugin: "x", name: "y" } } };
		const sender = { type: "text", text: '<sender kind="person" person="p1" name="Esteban"/>' };
		assert.equal(personSaid([sender, { type: "text", text: "Fix the login redirect" }], person), "Fix the login redirect");
		assert.equal(personSaid([sender, { type: "text", text: "Fix it" }, { type: "text", text: "expanded mention" }], { ...person, data: { ...person.data, mentions: [{ blocks: 1 }] } }), "Fix it");
		assert.equal(personSaid([sender, { type: "text", text: "Background task bg-1" }], plugin), undefined);
		assert.equal(personSaid([sender, { type: "text", text: "Relevant long-term memory from agentmemory:\n- x" }], person), undefined);
		assert.equal(personSaid([sender, { type: "text", text: "/name my name here" }], person), undefined);
		assert.equal(personSaid("plain", { kind: "pi.assistant" }), undefined);
	});

	it("parses the /name chat command and keeps it out of naming context", () => {
		assert.equal(parseNameCommand("/name my name here"), "my name here");
		assert.equal(parseNameCommand("  /name   Fix   login\nredirect "), "Fix login redirect");
		assert.equal(parseNameCommand("/name"), undefined);
		assert.equal(parseNameCommand("/name   "), undefined);
		assert.equal(parseNameCommand("/names other"), undefined);
		assert.equal(parseNameCommand("hello /name x"), undefined);
		assert.equal(parseNameCommand(`/name ${"a".repeat(300)}`)?.length, 200);
		assert.equal(
			nameCommandOfMessage([
				{ type: "text", text: '<sender kind="person" person="p1" name="Esteban"/>' },
				{ type: "text", text: "/name my name here" },
			]),
			"my name here",
		);
		// A mention expansion block never joins the command.
		assert.equal(
			nameCommandOfMessage([
				{ type: "text", text: '<sender kind="person" person="p1" name="Esteban"/>' },
				{ type: "text", text: "/name my name here" },
				{ type: "text", text: "file contents" },
			]),
			"my name here",
		);
		assert.equal(nameCommandOfMessage([{ type: "text", text: '<sender kind="plugin" plugin="x" name="y"/>' }, { type: "text", text: "/name nope" }]), undefined);
		assert.equal(nameCommandOfMessage([{ type: "text", text: '<sender kind="person" person="p1" name="E"/>' }, { type: "text", text: "/names other" }]), undefined);
	});

	it("tells a standalone /name from one steering into a run under way", () => {
		assert.equal(standaloneCommand([{ role: "user" }]), true);
		assert.equal(standaloneCommand([{ role: "user" }, { role: "assistant", stopReason: "stop" }, { role: "user" }]), true);
		assert.equal(standaloneCommand([{ role: "user" }, { role: "assistant", stopReason: "toolUse" }, { role: "toolResult" }, { role: "user" }]), false);
		assert.equal(standaloneCommand([{ role: "user" }, { role: "user" }]), false);
	});

	it("parses model overrides and exposes the default settings", () => {
		assert.deepEqual(parseModel("anthropic/claude-haiku"), { provider: "anthropic", id: "claude-haiku" });
		assert.equal(parseModel(""), undefined);
		assert.equal(parseModel("noslash"), undefined);
		assert.equal(DEFAULTS.trigger, "first-reply");
		assert.equal(DEFAULTS.enabled, true);
		assert.equal(DEFAULTS.maxLength, 100);
	});
});
