// The redaction hooks on Pi Roam's tool and generation tasks, over the pi-redact-all engine in lib/: the same ten
// layers, the same config file (`~/.config/pi/redact-all.json`, pi-redact-all's JSON shape). Tool output is redacted
// before it is committed (write tools are model output and left alone); user messages are redacted before a request;
// blocking (`blockMode`) is off by default.

import type { JsonObject } from "@earendil-works/pi-roam/v1";
import {
	GenerationTask,
	hook,
	ToolTask,
	type Message,
	type ToolExecutionResult,
	type UserMessage,
} from "@earendil-works/pi-roam/v1/worker";
import { loadConfig } from "./lib/config.js";
import { shouldBlock, inputContainsSensitiveSecrets } from "./lib/hooks/tool-call.js";
import { applyRedaction } from "./lib/hooks/tool-result.js";
import type { Config, RedactionContext } from "./lib/types.js";

/** Default write-like tools: model output, never redacted or blocked (pi-redact-all's list). */
const WRITE_TOOLS = new Set(["write", "edit", "ssh_write", "ssh_edit", "multi_edit"]);

/** Whether `name` is a write-like tool: write, edit, or an MCP tool whose verb is write. */
export function isWriteTool(name: string): boolean {
	return WRITE_TOOLS.has(name) || (name.startsWith("mcp__") && /__write/i.test(name));
}

/** What the hooks share: the config, and the paths of files whose private key was read in part. */
export type Redactor = {
	readonly config: Config;
	readonly partialPrivateKeyPaths: Set<string>;
};

/** A redactor over `config` (loaded from the config file when left out). */
export function makeRedactor(config: Config = loadConfig()): Redactor {
	return { config, partialPrivateKeyPaths: new Set() };
}

/** The redaction context of a tool call. */
function contextOf(redactor: Redactor, toolName: string, input: Record<string, unknown> | undefined): RedactionContext {
	const path = input?.path ?? input?.file_path ?? input?.file;
	const command = input?.command ?? input?.cmd;
	return {
		config: redactor.config,
		partialPrivateKeyPaths: redactor.partialPrivateKeyPaths,
		toolName,
		inputPath: typeof path === "string" ? path : undefined,
		command: typeof command === "string" ? command : undefined,
	};
}

/** The text content items of a tool result, redacted; the output as it came when nothing matched or the tool writes. */
export function redactToolResult(
	redactor: Redactor,
	toolName: string,
	input: Record<string, unknown> | undefined,
	output: ToolExecutionResult["output"],
): ToolExecutionResult["output"] {
	if (output === undefined || isWriteTool(toolName) || redactor.config.mode === "off") return output;
	const ctx = contextOf(redactor, toolName, input);
	const result = applyRedaction(
		{ toolName, toolCallId: "", input, content: output as never[] },
		ctx,
	);
	// Track a partial private key read, as the pi extension does: the next chunk of the file is redacted by path.
	if (toolName === "read" && ctx.inputPath !== undefined) {
		const text = output.find((item) => item.type === "text");
		if (text !== undefined && text.type === "text") {
			if (
				/-----BEGIN[ \t]+[\w -]*PRIVATE[ \t]+KEY-----/.test(text.text) &&
				!/-----END[ \t]+[\w -]*PRIVATE[ \t]+KEY-----/.test(text.text)
			) {
				redactor.partialPrivateKeyPaths.add(ctx.inputPath);
			} else if (/-----END[ \t]+[\w -]*PRIVATE[ \t]+KEY-----/.test(text.text)) {
				redactor.partialPrivateKeyPaths.delete(ctx.inputPath);
			}
		}
	}
	return result.content === undefined ? output : (result.content as ToolExecutionResult["output"]);
}

/** The block a tool call gets, when `blockMode` is on and the call reads a sensitive path or carries a secret. */
export function blockToolCall(
	redactor: Redactor,
	toolName: string,
	input: Record<string, unknown> | undefined,
): string | undefined {
	if (!redactor.config.blockMode || isWriteTool(toolName) || redactor.config.mode === "off") return undefined;
	const event = { toolName, input };
	return shouldBlock(event, redactor.config)?.reason ?? inputContainsSensitiveSecrets(event, redactor.config)?.reason;
}

/** The text of a user message, redacted (string content, or its text blocks); unchanged when nothing matched. */
export function redactUserMessage(redactor: Redactor, message: UserMessage): UserMessage {
	if (redactor.config.mode === "off") return message;
	const ctx = contextOf(redactor, "user_input", undefined);
	if (typeof message.content === "string") {
		const result = applyRedaction(
			{ toolName: "user_input", toolCallId: "", content: [{ type: "text", text: message.content }] },
			ctx,
		);
		const text = result.content?.[0];
		return text !== undefined && text.type === "text" ? { ...message, content: text.text } : message;
	}
	let changed = false;
	const content = message.content.map((item) => {
		if (item.type !== "text") return item;
		const result = applyRedaction(
			{ toolName: "user_input", toolCallId: "", content: [{ type: "text", text: item.text }] },
			ctx,
		);
		const text = result.content?.[0];
		if (text === undefined || text.type !== "text" || text.text === item.text) return item;
		changed = true;
		return { ...item, text: text.text };
	});
	return changed ? { ...message, content } : message;
}

/** The redaction hooks: tool results, user messages, and optional blocking before a tool runs. */
export function redactionHooks(redactor: Redactor = makeRedactor()) {
	return [
		hook(ToolTask, {
			afterTool: async (call, result, _api, context) => {
				// Nested calls feed a code-mode script, not the model: the script's own output is redacted when its tool
				// runs, except nested reads, whose path protection must still hold.
				if (call.parent !== undefined && call.name !== "read") return undefined;
				const output = redactToolResult(redactor, call.name, call.arguments, result.output);
				return output === result.output ? undefined : { ...result, output };
			},
			beforeTool: async (call, _api, _context) => {
				const reason = blockToolCall(redactor, call.name, call.arguments);
				return reason === undefined ? undefined : { block: reason };
			},
		}),
		hook(GenerationTask, {
			beforeRequest: (request, _api, _context) => {
				let changed = false;
				const messages = request.messages.map((message): Message => {
					if (message.role !== "user") return message;
					const redacted = redactUserMessage(redactor, message as UserMessage);
					if (redacted !== message) changed = true;
					return redacted;
				});
				return changed ? { messages } : undefined;
			},
		}),
	];
}
