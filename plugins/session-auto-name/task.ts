// The auto-name task: after each answered run it counts the turn, and when due asks a model for a short session name
// and renames the session's workspace. The first rename happens only while the session still carries Pi Roam's
// mechanical first-message name; a later re-rename only replaces a name this plugin set. Any other name is a person's
// or the agent's and is never overwritten. The name is re-read right before the rename, so a manual rename made while
// the model was answering stays.

import type { Context } from "@earendil-works/pi-roam/v1";
import { inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { defineDoc, defineTask, type TaskRuntime, type TextContent } from "@earendil-works/pi-roam/v1/worker";
import { parseModel, type SessionAutoNameSettings } from "./config.ts";
import { nameFromFirstMessage, sanitizeName, systemPromptFor, userPromptFor } from "./lib/naming.ts";
import { currentSessionName, parseNameCommand, renameSession } from "./lib/session.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";

/** The per-conversation bookkeeping: answered runs counted, whether the first naming settled, failed first attempts, and the last name this plugin set. */
export type SessionNameState = { turns: number; firstDone: boolean; firstAttempts?: number; lastAutoName?: string };

export const SessionNameDoc = defineDoc<SessionNameState>({
	kind: sessionAutoNamePlugin.id("names"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ turns: 0, firstDone: false, firstAttempts: 0 }),
	checkpointWhen: () => true,
});

export type AutoNameInput = {
	session: string;
	projectName?: string;
	settings: {
		trigger: "first-reply" | "first-input";
		model: string;
		thinking: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
		style: "natural" | "slug" | "topic-project";
		language: string;
		reRenameEveryNTurns: number;
		maxLength: number;
	};
};

export type AutoNameState = { phase: "name" };

/** The naming call: two attempts, each bounded, so the conversation is not held long by a slow provider. */
const MODEL_ATTEMPTS = 2;
const MODEL_TIMEOUT_MS = 15_000;
const MODEL_MAX_TOKENS = 2048;
/** First-naming attempts that fail (model error, refused rename) before the plugin gives up on this conversation. */
const MAX_FIRST_ATTEMPTS = 3;
const RECALL_PREFIX = "Relevant long-term memory from";

function textBlocks(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((block): block is TextContent => typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string")
		.map((block) => block.text)
		.join("\n");
}

/**
 * What a person said in user input `entry`: the blocks after the sender block and the chat digest, before the mention
 * expansions (`saidParts`), for a person's input only. A `/name` command is not naming context. Undefined otherwise.
 */
export function personSaid(content: unknown, entry: { readonly kind: string; readonly data?: unknown }): string | undefined {
	if (inputAuthor(entry)?.kind !== "person") return undefined;
	const said = textBlocks(saidParts(Array.isArray(content) ? content : [content], entry)).trim();
	if (said === "" || said.startsWith(RECALL_PREFIX) || parseNameCommand(said) !== undefined) return undefined;
	return said;
}

/**
 * Whether a `/name` command is the only pending input: nothing before it, or an assistant answer that ended its run.
 * When the command steers into a run under way (a tool loop, or queued beside another message), the history must stay
 * so the model keeps working.
 */
export function standaloneCommand(messages: readonly { readonly role?: unknown; readonly stopReason?: unknown }[]): boolean {
	const before = messages
		.slice(0, -1)
		.findLast((message) => message.role === "user" || message.role === "assistant" || message.role === "toolResult");
	return before === undefined || (before.role === "assistant" && before.stopReason === "stop");
}

function assistantText(content: unknown): string {
	return textBlocks(content).trim();
}

async function conversationTexts(
	runtime: TaskRuntime<AutoNameInput, AutoNameState, null, object>,
	context: Context,
): Promise<{ firstUser: string; firstAssistant: string; recent: string[] }> {
	const view = await runtime.context(runtime.conversationId, context);
	const said: string[] = [];
	let firstAssistant = "";
	for (const entry of view.entries) {
		for (const message of entry.model ?? []) {
			if (message.role === "user") {
				const text = personSaid(message.content, entry);
				if (text !== undefined) said.push(text);
			} else if (message.role === "assistant" && firstAssistant === "") {
				const text = assistantText(message.content);
				if (text !== "") firstAssistant = text;
			}
		}
	}
	return { firstUser: said[0] ?? "", firstAssistant, recent: said.slice(-5) };
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			resolve();
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

async function askModel(
	runtime: TaskRuntime<AutoNameInput, AutoNameState, null, object>,
	context: Context,
	settings: AutoNameInput["settings"],
	system: string,
	user: string,
): Promise<string | undefined> {
	const agent = await runtime.agent(context);
	const parsed = settings.model === "" ? undefined : parseModel(settings.model);
	const ref = parsed !== undefined ? { provider: parsed.provider, modelId: parsed.id } : agent.model;
	if (ref === undefined) return undefined;
	const model = runtime.models.getModel(ref.provider, ref.modelId);
	if (model === undefined) return undefined;
	const maxTokens = Math.min(MODEL_MAX_TOKENS, model.maxTokens > 0 ? model.maxTokens : MODEL_MAX_TOKENS);
	for (let attempt = 1; attempt <= MODEL_ATTEMPTS; attempt += 1) {
		if (runtime.signal.aborted) throw new Error("aborted");
		try {
			const options: Record<string, unknown> = {
				maxTokens,
				cacheRetention: "none",
				signal: AbortSignal.any([runtime.signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]),
			};
			if (settings.thinking !== "off") options.reasoning = settings.thinking;
			const message = await runtime.models.completeSimple(
				model,
				{
					systemPrompt: system,
					messages: [{ role: "user", content: [{ type: "text", text: user }], timestamp: runtime.now() }],
				},
				options as never,
			);
			if (message.stopReason === "stop") {
				const text = message.content
					.filter((block): block is TextContent => block.type === "text")
					.map((block) => block.text)
					.join("\n")
					.trim();
				if (text !== "") return text;
			}
		} catch (error) {
			if (runtime.signal.aborted) throw error;
		}
		if (attempt < MODEL_ATTEMPTS) await sleepAbortable(500 * attempt, runtime.signal);
	}
	return undefined;
}

export const AutoNameTask = defineTask<AutoNameInput, AutoNameState, null, object>({
	name: sessionAutoNamePlugin.id("name"),
	version: 1,
	initial: () => ({ phase: "name" }),
	phases: {
		name: async (task, runtime, context) => {
			const input = task.input;
			const settings = input.settings;
			const state = (await runtime.snapshot(SessionNameDoc, runtime.conversationId, context)) ?? { turns: 0, firstDone: false, firstAttempts: 0 };
			const turns = state.turns + 1;
			const first = !state.firstDone;
			const reRename = !first && settings.reRenameEveryNTurns > 0 && turns % settings.reRenameEveryNTurns === 0;
			// One commit: the bookkeeping write and the terminal state together, so a crash cannot count the turn twice.
			const finish = async (change: { readonly done?: boolean; readonly failed?: boolean; readonly lastAutoName?: string } = {}): Promise<void> => {
				await runtime.commit(async (tx) => {
					const doc = await tx.doc(SessionNameDoc, runtime.conversationId);
					doc.turns = turns;
					if (change.done === true) doc.firstDone = true;
					if (change.failed === true) {
						const attempts = (doc.firstAttempts ?? 0) + 1;
						doc.firstAttempts = attempts;
						if (attempts >= MAX_FIRST_ATTEMPTS) doc.firstDone = true;
					}
					if (change.lastAutoName !== undefined) doc.lastAutoName = change.lastAutoName;
					return { status: "terminal", outcome: { status: "completed", result: null } };
				}, context);
			};
			if (!first && !reRename) return await finish();
			const texts = await conversationTexts(runtime, context);
			if (texts.firstUser === "") return await finish(first ? { done: true } : {});
			const current = await currentSessionName(input.session, context);
			if (current === undefined) return await finish(first ? { failed: true } : {});
			if (first) {
				// Only Pi Roam's own mechanical first-message name is replaced; any other name was chosen on purpose.
				if (current !== nameFromFirstMessage(texts.firstUser)) return await finish({ done: true });
			} else if (state.lastAutoName === undefined || current !== state.lastAutoName) {
				return await finish();
			}
			const system = systemPromptFor(settings.style, settings.maxLength, settings.language, input.projectName);
			const user = userPromptFor({
				firstUser: texts.firstUser,
				assistant: settings.trigger === "first-reply" ? texts.firstAssistant : undefined,
				recent: reRename ? texts.recent : undefined,
				projectName: input.projectName,
			});
			const raw = await askModel(runtime, context, settings, system, user);
			const name = raw === undefined ? undefined : sanitizeName(raw, settings.style, settings.maxLength);
			if (name === undefined || name === current) return await finish(first ? { failed: true } : {});
			// Re-read just before the rename: a manual rename made while the model was answering stays.
			const again = await currentSessionName(input.session, context);
			if (again !== current) return await finish(first ? { done: true } : {});
			const renamed = await renameSession(input.session, name, context);
			return await finish(renamed ? { done: true, lastAutoName: name } : first ? { failed: true } : {});
		},
	},
	abort: async (_task, runtime, context) => {
		await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
	},
});

export type { SessionAutoNameSettings };
