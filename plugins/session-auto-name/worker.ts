// The session auto name plugin on a session's worker: a part of the `Session auto name` settings thing. The nearest
// held thing's settings decide whether naming runs and how; after each answered run a small task counts the turn and,
// when due, asks a model for a name and renames the session. With no thing held the defaults apply.

import { basename } from "node:path";
import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineTask, GenerationTask, hook, hookTask, type HookApi, type Context, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, SessionHarness, thingHarness, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULTS, type SessionAutoNameSettings } from "./config.ts";
import { SessionAutoNameSettingsKind } from "./contract.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";
import { nameCommandOfMessage, renameSession } from "./lib/session.ts";
import { AutoNameTask, standaloneCommand, type AutoNameInput } from "./task.ts";

/** The session's working folder name (for the topic-project style), or undefined. */
async function projectNameOf(harness: { readonly value: OpenHarness | undefined }, api: HookApi, context: Context): Promise<string | undefined> {
	try {
		const open = harness.value;
		if (open === undefined) return undefined;
		const location = await open.location(conversationKey(api.conversationId), context);
		if (location === undefined) return undefined;
		const env = await open.env(location, context);
		if (env === undefined) return undefined;
		const name = basename(env.cwd);
		return name === "" ? undefined : name;
	} catch {
		return undefined;
	}
}

export default defineFacet((host) => {
	// A host-lifetime object: the registries are read from it (the session id, the working folder).
	contribute(host, sessionAutoNamePlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		const runtime = part.registry(WorkerRuntime);
		thingHarness(part as never, SessionAutoNameSettingsKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			const settings: SessionAutoNameSettings =
				read === undefined
					? DEFAULTS
					: {
							enabled: read.enabled.value,
							trigger: read.trigger.value,
							model: read.model.value,
							thinking: read.thinking.value,
							style: read.style.value,
							language: read.language.value,
							reRenameEveryNTurns: read.reRenameEveryNTurns.value,
							maxLength: read.maxLength.value,
						};
			const input = (projectName: string | undefined): AutoNameInput => ({
				session: runtime.value.session,
				...(projectName === undefined ? {} : { projectName }),
				settings: {
					trigger: settings.trigger,
					model: settings.model,
					thinking: settings.thinking,
					style: settings.style,
					language: settings.language,
					reRenameEveryNTurns: settings.reRenameEveryNTurns,
					maxLength: settings.maxLength,
				},
			});
			return {
				tasks: [AutoNameTask],
				hooks: [
					hook(GenerationTask, {
						// `/name <text>` typed in chat renames the session instead of reaching the model as a request: the
						// message is replaced by a short note so the model answers a confirmation, and the name is set
						// through the session's own Rename tick. Works whatever `enabled` says.
						beforeRequest: async (request, api, context) => {
							const last = request.messages[request.messages.length - 1];
							if (last === undefined || last.role !== "user") return undefined;
							const name = nameCommandOfMessage(last.content);
							if (name === undefined) return undefined;
							const key = sessionAutoNamePlugin.id("name-command");
							const marker = `${name}`;
							const standalone = standaloneCommand(request.messages);
							const prior = await api.memo<{ readonly command: string; readonly note: string }>(key, context);
							let renamed: boolean;
							if (prior !== undefined && prior.command === marker) {
								renamed = !prior.note.includes("refused");
							} else {
								renamed = await renameSession(runtime.value.session, name, context);
							}
							// A standalone command costs a few tokens: the request carries only the note (no system prompt, no
							// history). A command steering into a run under way (a tool loop, or queued beside a message) keeps the
							// history so the model continues its work; only the command message is replaced.
							const note = standalone
								? renamed
									? `The user renamed this session to "${name}". Reply with one short confirmation.`
									: `The user asked to rename this session to "${name}", but the rename was refused. Reply with one short note saying so.`
								: renamed
									? `The user renamed this session to "${name}" (a chat command, not a task). Continue your current work; mention the rename only if asked.`
									: `The user asked to rename this session to "${name}", but the rename was refused. Continue your current work.`;
							if (prior === undefined || prior.command !== marker) await api.memo(key, { command: marker, note }, context);
							const replacement = { role: "user" as const, content: [{ type: "text" as const, text: note }], timestamp: last.timestamp };
							return { messages: standalone ? [replacement] : [...request.messages.slice(0, -1), replacement] };
						},
						// After each answered run: the task counts the turn and names the session when due.
						afterRun: async (_run, api, context) => {
							if (!settings.enabled) return undefined;
							const projectName = await projectNameOf(harness, api, context);
							return { tasks: [hookTask(AutoNameTask, input(projectName))] };
						},
					}),
				],
				again:
					read === undefined
						? undefined
						: againWhen(
								[read.enabled, read.trigger, read.model, read.thinking, read.style, read.language, read.reRenameEveryNTurns, read.maxLength],
								(value) => value,
							),
			};
		});
	});
});
