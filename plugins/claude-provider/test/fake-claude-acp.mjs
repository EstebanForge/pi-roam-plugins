#!/usr/bin/env node
// A fake Claude ACP adapter for the stream tests: initialize, session/new, session/prompt and the permission request.
import fs from "node:fs";
import readline from "node:readline";

const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const configOptions = [
	{
		id: "model",
		currentValue: "sonnet",
		options: [{ value: "sonnet" }, { value: "haiku" }],
	},
	{
		id: "effort",
		currentValue: "medium",
		options: [{ value: "low" }, { value: "medium" }, { value: "high" }],
	},
];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });
let promptCount = 0;
let pendingPermission = null;

const thought = (sid, text) =>
	send({
		jsonrpc: "2.0",
		method: "session/update",
		params: { sessionId: sid, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } } },
	});
const message = (sid, text) =>
	send({
		jsonrpc: "2.0",
		method: "session/update",
		params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
	});
const finish = (id, usage) => send({ jsonrpc: "2.0", id, result: usage === undefined ? { stopReason: "end_turn" } : { stopReason: "end_turn", usage } });
const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };

rl.on("line", (line) => {
	const trimmed = line.trim();
	if (!trimmed) return;
	const msg = JSON.parse(trimmed);
	if (msg.method === "initialize") {
		send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, capabilities: {} } });
		return;
	}
	if (msg.method === "session/new") {
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fake-claude-1", configOptions } });
		return;
	}
	if (msg.method === "session/set_config_option") {
		send({ jsonrpc: "2.0", id: msg.id, result: { configOptions } });
		return;
	}
	if (msg.method === "session/cancel" || msg.method === "session/close") {
		if (msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, result: {} });
		return;
	}
	if (msg.method === "session/prompt") {
		const sid = msg.params.sessionId;
		const text = msg.params?.prompt?.[0]?.text ?? "";
		const log = process.env.FAKE_CLAUDE_PROMPT_LOG;
		if (log) fs.appendFileSync(log, `${JSON.stringify(text)}\n`);
		promptCount++;
		if (process.env.FAKE_CLAUDE_EMPTY_ALWAYS === "1") {
			thought(sid, "Thinking...");
			finish(msg.id, usage);
			return;
		}
		if (process.env.FAKE_CLAUDE_EMPTY_FIRST === "1") {
			thought(sid, "Thinking...");
			if (promptCount === 1) finish(msg.id, usage);
			else {
				message(sid, "answer after nudge");
				finish(msg.id, usage);
			}
			return;
		}
		if (process.env.FAKE_CLAUDE_EMPTY_AFTER_REFUSAL === "1") {
			if (promptCount === 1) {
				thought(sid, "Thinking...");
				send({
					jsonrpc: "2.0",
					id: 99,
					method: "session/request_permission",
					params: {
						toolCall: { name: "read_file" },
						options: [
							{ optionId: "allow-once", kind: "allow_once", name: "Allow" },
							{ optionId: "reject-once", kind: "reject_once", name: "Reject" },
						],
					},
				});
				pendingPermission = (result) => {
					thought(sid, `permission=${result?.outcome?.optionId ?? "none"}`);
					finish(msg.id, usage);
				};
				return;
			}
			thought(sid, "Thinking...");
			message(sid, "continued with mcp");
			finish(msg.id, usage);
			return;
		}
		message(sid, "ok");
		finish(msg.id);
		return;
	}
	if (msg.id === 99 && pendingPermission) {
		const fn = pendingPermission;
		pendingPermission = null;
		fn(msg.result);
	}
});
