#!/usr/bin/env node
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);

if (args[0] === "--version") {
	if (process.env.FAKE_AGY_FAIL_LOGGED_OUT === "1") {
		console.error("Not signed in. Run `agy` to sign in.");
		process.exit(1);
	}
	console.log("1.6.2-fake");
	process.exit(0);
}

if (args[0] === "models") {
	if (process.env.FAKE_AGY_FAIL_LOGGED_OUT === "1") {
		console.error("Please log in with Google.");
		process.exit(1);
	}
	console.log("Fetching available models...");
	console.log("gemini-helium-low\tGemini Helium (Low)");
	console.log("gemini-helium-medium\tGemini Helium (Medium)");
	console.log("gemini-helium-high\tGemini Helium (High)");
	console.log("gemini-helium-xhigh\tGemini Helium (XHigh)");
	console.log("gemini-pro-orchestrator\tOrchestrator (Carbon)");
	console.log("claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)");
	console.log("claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)");
	console.log("gpt-oss-120b\tGPT OSS 120B");
	process.exit(0);
}

if (args[0] === "acp") {
	const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
	const config = {};
	const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
	let seenMcpServers = [];
	let seenCaps = null;
	let pendingPermResolve = null;
	let promptCount = 0;
	const logPrompt = (text) => {
		const log = process.env.FAKE_AGY_PROMPT_LOG;
		if (log) fs.appendFileSync(log, `${JSON.stringify(text)}\n`);
	};
	const sendUpdate = (sid, update) =>
		send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update } });
	const thought = (sid, text) =>
		sendUpdate(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } });
	const message = (sid, text) =>
		sendUpdate(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
	const finish = (id, stopReason, usage) =>
		send({ jsonrpc: "2.0", id, result: usage === undefined ? { stopReason } : { stopReason, usage } });

	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		const msg = JSON.parse(trimmed);

		if (msg.method === "initialize") {
			seenCaps = msg.params?.clientCapabilities ?? null;
			send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, capabilities: {} } });
			return;
		}
		if (msg.method === "session/new") {
			seenMcpServers = Array.isArray(msg.params?.mcpServers) ? msg.params.mcpServers : [];
			send({
				jsonrpc: "2.0",
				id: msg.id,
				result: {
					sessionId: "fake-session-1",
					configOptions: [
						{ id: "model", options: [{ value: "gemini-helium" }, { value: "claude-sonnet-5-5" }] },
						{ id: "thought_level", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] },
					],
				},
			});
			return;
		}
		if (msg.method === "session/set_config_option") {
			config[msg.params.configId] = msg.params.value;
			send({ jsonrpc: "2.0", id: msg.id, result: {} });
			return;
		}
		if (msg.method === "session/prompt") {
			if (process.env.FAKE_AGY_CRASH_MID_TURN === "1") {
				process.exit(2);
			}
			const sid = msg.params.sessionId;
			const promptText = msg.params?.prompt?.[0]?.text ?? "";
			promptCount++;
			logPrompt(promptText);
			if (process.env.FAKE_AGY_CATALOG_ALWAYS === "1") {
				message(sid, "plan model not specified: failed to construct executor");
				finish(msg.id, "end_turn");
				return;
			}
			if (process.env.FAKE_AGY_EMPTY_ALWAYS === "1") {
				thought(sid, "Thinking...");
				finish(msg.id, "end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
				return;
			}
			if (process.env.FAKE_AGY_EMPTY_FIRST === "1") {
				thought(sid, "Thinking...");
				if (promptCount === 1) {
					finish(msg.id, "end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
					return;
				}
				message(sid, "answer after nudge");
				finish(msg.id, "end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
				return;
			}
			if (process.env.FAKE_AGY_EMPTY_AFTER_REFUSAL === "1") {
				if (promptCount === 1) {
					thought(sid, "Thinking...");
					const options = [
						{ optionId: "allow-once", kind: "allow_once", name: "Allow" },
						{ optionId: "reject-once", kind: "reject_once", name: "Reject" },
					];
					send({
						jsonrpc: "2.0",
						id: 99,
						method: "session/request_permission",
						params: { toolCall: { name: "read_file" }, options },
					});
					pendingPermResolve = (permResult) => {
						thought(sid, `permission=${permResult?.outcome?.optionId ?? "none"}`);
						finish(msg.id, "end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
					};
					return;
				}
				thought(sid, "Thinking...");
				message(sid, "continued with mcp");
				finish(msg.id, "end_turn", { inputTokens: 10, outputTokens: 5, totalTokens: 15 });
				return;
			}
			if (process.env.FAKE_AGY_NOISE === "1") {
				process.stdout.write("Opening in existing browser session.\n");
			}
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: sid,
					update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking..." } },
				},
			});
			if (process.env.FAKE_AGY_ASK_PERMISSION === "1" || process.env.FAKE_AGY_PERM_NO_REJECT === "1") {
				const options =
					process.env.FAKE_AGY_PERM_NO_REJECT === "1"
						? [{ optionId: "allow-once", kind: "allow_once", name: "Allow" }]
						: [
								{ optionId: "allow-once", kind: "allow_once", name: "Allow" },
								{ optionId: "reject-once", kind: "reject_once", name: "Reject" },
							];
				send({
					jsonrpc: "2.0",
					id: 99,
					method: "session/request_permission",
					params: { options },
				});
				pendingPermResolve = (permResult) => {
					const outcome = permResult?.outcome?.optionId ?? permResult?.outcome?.outcome ?? "none";
					const reply = `model=${config.model ?? ""} effort=${config.thought_level ?? ""} perm=${outcome} mcp=${seenMcpServers.length}`;
					send({
						jsonrpc: "2.0",
						method: "session/update",
						params: {
							sessionId: sid,
							update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } },
						},
					});
					send({
						jsonrpc: "2.0",
						id: msg.id,
						result: { stopReason: "end_turn", usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 } },
					});
				};
				return;
			}
			const fsShape = typeof seenCaps?.fs === "object" && seenCaps?.fs?.readTextFile === false ? "obj" : "bad";
			const reply = `model=${config.model ?? ""} effort=${config.thought_level ?? ""} fs=${fsShape} mcp=${seenMcpServers.length}`;
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: sid,
					update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } },
				},
			});
			send({
				jsonrpc: "2.0",
				id: msg.id,
				result: { stopReason: "end_turn" },
			});
			return;
		}
		if (msg.method === "session/close") {
			send({ jsonrpc: "2.0", id: msg.id, result: {} });
			return;
		}
		if (msg.id === 99 && pendingPermResolve) {
			const fn = pendingPermResolve;
			pendingPermResolve = null;
			fn(msg.result);
		}
	});
}
