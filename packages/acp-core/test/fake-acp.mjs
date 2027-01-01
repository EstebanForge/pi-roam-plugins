#!/usr/bin/env node
// A fake ACP peer for the core tests: initialize, session/new, session/set_config_option, session/prompt and the
// permission request, with modes selected by environment variables.
import crypto from "node:crypto";
import fs from "node:fs";
import readline from "node:readline";

const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const baseOptions = [
	{
		id: "model",
		currentValue: "sonnet",
		options: [{ value: "sonnet" }, { value: "haiku" }, { value: "gemini-helium" }],
	},
	{ id: "effort", currentValue: "medium", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] },
	{ id: "thought_level", currentValue: "medium", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] },
];
let configOptions = baseOptions;
let model = "";
let meta;
let mcpCount = 0;
let mcpServers = [];
let promptCount = 0;
let pendingPermission = null;
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Number.POSITIVE_INFINITY });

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
const finish = (id, usage) =>
	send({
		jsonrpc: "2.0",
		id,
		result: usage === undefined ? { stopReason: "end_turn" } : { stopReason: "end_turn", usage },
	});
const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };

rl.on("line", async (line) => {
	const trimmed = line.trim();
	if (!trimmed) return;
	const msg = JSON.parse(trimmed);
	if (msg.method === "initialize") {
		send({
			jsonrpc: "2.0",
			id: msg.id,
			result: {
				protocolVersion: 1,
				capabilities: {},
				...(process.env.FAKE_ACP_IMAGE_CAP === "1"
					? { agentCapabilities: { promptCapabilities: { image: true } } }
					: {}),
			},
		});
		return;
	}
	if (msg.method === "session/new") {
		const sessionLog = process.env.FAKE_ACP_SESSION_LOG;
		if (sessionLog) fs.appendFileSync(sessionLog, "new\n");
		meta = msg.params?._meta;
		mcpCount = Array.isArray(msg.params?.mcpServers) ? msg.params.mcpServers.length : 0;
		mcpServers = Array.isArray(msg.params?.mcpServers) ? msg.params.mcpServers : [];
		if (process.env.FAKE_ACP_NOISE === "1") process.stdout.write("Opening in existing browser session.\n");
		send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "fake-session-1", configOptions } });
		return;
	}
	if (msg.method === "session/resume") {
		const sessionLog = process.env.FAKE_ACP_SESSION_LOG;
		if (sessionLog) fs.appendFileSync(sessionLog, "resume\n");
		if (process.env.FAKE_ACP_RESUME_FAIL === "1") {
			send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "no such session" } });
			return;
		}
		meta = msg.params?._meta;
		mcpCount = Array.isArray(msg.params?.mcpServers) ? msg.params.mcpServers.length : 0;
		mcpServers = Array.isArray(msg.params?.mcpServers) ? msg.params.mcpServers : [];
		send({ jsonrpc: "2.0", id: msg.id, result: { configOptions } });
		return;
	}
	if (msg.method === "session/set_config_option") {
		const configLog = process.env.FAKE_ACP_CONFIG_LOG;
		if (configLog)
			fs.appendFileSync(
				configLog,
				`${JSON.stringify({ configId: msg.params.configId, value: msg.params.value })}\n`,
			);
		if (msg.params.configId === "model") {
			model = msg.params.value;
			// A model without effort (haiku) drops the effort option, as the real Claude adapter does.
			configOptions = msg.params.value === "haiku" ? baseOptions.filter((o) => o.id !== "effort") : baseOptions;
		}
		send({ jsonrpc: "2.0", id: msg.id, result: { configOptions } });
		return;
	}
	if (msg.method === "session/cancel" || msg.method === "session/close") {
		if (msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, result: {} });
		return;
	}
	if (msg.method === "session/prompt") {
		if (process.env.FAKE_ACP_CRASH_MID_TURN === "1") process.exit(2);
		if (process.env.FAKE_ACP_QUOTA === "1") {
			const seconds = Math.floor(Date.parse("2026-12-25T17:30:00Z") / 1000);
			send({
				jsonrpc: "2.0",
				id: msg.id,
				error: {
					code: -32003,
					message: "Quota exceeded",
					data: {
						poolId: "plan",
						meterId: "five_hour",
						resetsAt: "2026-12-25T17:30:00.000Z",
						errorKind: "rate_limit",
						rateLimit: { rateLimitType: "five_hour", resetsAt: seconds },
					},
				},
			});
			return;
		}
		const sid = msg.params.sessionId;
		const text = msg.params?.prompt?.[0]?.text ?? "";
		const log = process.env.FAKE_ACP_PROMPT_LOG;
		if (log) fs.appendFileSync(log, `${JSON.stringify(text)}\n`);
		const imageLog = process.env.FAKE_ACP_IMAGE_LOG;
		if (imageLog) {
			const images = (msg.params?.prompt ?? []).filter((block) => block?.type === "image");
			fs.appendFileSync(imageLog, `${JSON.stringify(images)}\n`);
		}
		if (
			process.env.FAKE_ACP_REJECT_IMAGE === "1" &&
			(msg.params?.prompt ?? []).some((block) => block?.type === "image")
		) {
			send({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "image too large" } });
			return;
		}
		if (process.env.FAKE_ACP_DELAY_MS) {
			await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_ACP_DELAY_MS)));
		}
		const countFile = process.env.FAKE_ACP_COUNT_FILE;
		if (countFile) {
			const previous = Number(fs.existsSync(countFile) ? fs.readFileSync(countFile, "utf8").trim() : "0") || 0;
			promptCount = previous + 1;
			fs.writeFileSync(countFile, String(promptCount));
		} else {
			promptCount++;
		}
		if (process.env.FAKE_ACP_USAGE_USED) {
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: {
					sessionId: sid,
					update: {
						sessionUpdate: "usage_update",
						used: Number(process.env.FAKE_ACP_USAGE_USED),
						size: 200000,
					},
				},
			});
		}
		if (process.env.FAKE_ACP_QUOTA_PROMPT && promptCount === Number(process.env.FAKE_ACP_QUOTA_PROMPT)) {
			send({
				jsonrpc: "2.0",
				id: msg.id,
				error: {
					code: -32003,
					message: "Quota exceeded",
					data: { errorKind: "rate_limit", rateLimit: { rateLimitType: "five_hour" } },
				},
			});
			return;
		}
		if (process.env.FAKE_ACP_STOP_PROMPT && promptCount === Number(process.env.FAKE_ACP_STOP_PROMPT)) {
			message(sid, "cut short");
			send({
				jsonrpc: "2.0",
				id: msg.id,
				result: { stopReason: process.env.FAKE_ACP_STOP_REASON ?? "max_tokens", usage },
			});
			return;
		}
		if (process.env.FAKE_ACP_THOUGHT_PROMPT && promptCount === Number(process.env.FAKE_ACP_THOUGHT_PROMPT)) {
			thought(sid, "hidden thinking");
		}
		if (process.env.FAKE_ACP_BIG_SUMMARY_PROMPT && promptCount === Number(process.env.FAKE_ACP_BIG_SUMMARY_PROMPT)) {
			message(sid, "S".repeat(Number(process.env.FAKE_ACP_BIG_SUMMARY_BYTES ?? "20000")));
			finish(msg.id, process.env.FAKE_ACP_RESULT_USAGE === "1" ? usage : undefined);
			return;
		}
		if (process.env.FAKE_ACP_TOOL_CALL === "1") {
			// Call the bridged MCP tool and answer with what it returned; the stream parks until Pi Roam sends the result.
			const server = mcpServers[0];
			const headers = { "content-type": "application/json" };
			for (const header of server?.headers ?? []) headers[header.name] = header.value;
			void fetch(server.url, {
				method: "POST",
				headers,
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "tools/call",
					params: { name: "read", arguments: { path: "x" } },
				}),
			})
				.then((response) => response.json())
				.then((json) => {
					const text = (json.result?.content ?? []).map((item) => item.text ?? "").join("");
					message(sid, `tool said: ${text}`);
					finish(msg.id, usage);
				})
				.catch(() => finish(msg.id));
			return;
		}
		if (process.env.FAKE_ACP_TRANSIENT_ALWAYS === "1") {
			message(sid, "plan model not specified: failed to construct executor");
			finish(msg.id);
			return;
		}
		if (process.env.FAKE_ACP_TRANSIENT_FIRST === "1") {
			if (promptCount === 1) {
				message(sid, "plan model not specified: failed to construct executor");
				finish(msg.id);
				return;
			}
			message(sid, "answer after transient");
			finish(msg.id, usage);
			return;
		}
		if (process.env.FAKE_ACP_EMPTY_ALWAYS === "1") {
			thought(sid, "Thinking...");
			finish(msg.id, usage);
			return;
		}
		if (process.env.FAKE_ACP_EMPTY_FIRST === "1") {
			thought(sid, "Thinking...");
			if (promptCount === 1) finish(msg.id, usage);
			else {
				message(sid, "answer after nudge");
				finish(msg.id, usage);
			}
			return;
		}
		if (process.env.FAKE_ACP_CANCEL_AFTER_REFUSAL === "1") {
			if (promptCount === 1) {
				thought(sid, "Thinking...");
				// Codex-shaped native request: no tool name, the only reject option is cancel, and cancelling stops the turn.
				send({
					jsonrpc: "2.0",
					id: 99,
					method: "session/request_permission",
					params: {
						toolCall: { toolCallId: "edit-1", kind: "edit", status: "pending" },
						options: [
							{ optionId: "allow_once", kind: "allow_once", name: "Yes, proceed" },
							{ optionId: "allow_for_session", kind: "allow_always", name: "Yes, and don't ask again" },
							{ optionId: "cancel", kind: "reject_once", name: "No, and tell Codex what to do differently" },
						],
					},
				});
				pendingPermission = () => {
					send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "cancelled" } });
				};
				return;
			}
			message(sid, "continued with mcp");
			finish(msg.id, usage);
			return;
		}
		if (process.env.FAKE_ACP_EMPTY_AFTER_REFUSAL === "1") {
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
		if (process.env.FAKE_ACP_ASK_PERMISSION === "1" || process.env.FAKE_ACP_PERM_NO_REJECT === "1") {
			const toolName = process.env.FAKE_ACP_PERM_TOOL ?? "read_file";
			const options =
				process.env.FAKE_ACP_PERM_NO_REJECT === "1"
					? [{ optionId: "allow-once", kind: "allow_once", name: "Allow" }]
					: [
							{ optionId: "allow-once", kind: "allow_once", name: "Allow" },
							{ optionId: "reject-once", kind: "reject_once", name: "Reject" },
						];
			send({
				jsonrpc: "2.0",
				id: 99,
				method: "session/request_permission",
				params: { toolCall: { name: toolName }, options },
			});
			pendingPermission = (result) => {
				const outcome = result?.outcome?.optionId ?? result?.outcome?.outcome ?? "none";
				message(sid, `model=${model} perm=${outcome} mcp=${mcpCount} meta=${meta === undefined ? "none" : "yes"}`);
				finish(msg.id, usage);
			};
			return;
		}
		if (process.env.FAKE_ACP_ECHO_SUMMARY === "1") {
			// A deterministic digest of the prompt, so a test can tell which step's answer reached it.
			const digest = crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
			message(sid, `SUMMARY ${digest}`);
			finish(msg.id, process.env.FAKE_ACP_RESULT_USAGE === "1" ? usage : undefined);
			return;
		}
		message(sid, `ok model=${model} mcp=${mcpCount} meta=${meta === undefined ? "none" : "yes"}`);
		finish(msg.id, process.env.FAKE_ACP_RESULT_USAGE === "1" ? usage : undefined);
		return;
	}
	if (msg.id === 99 && pendingPermission) {
		const fn = pendingPermission;
		pendingPermission = null;
		fn(msg.result);
	}
});
