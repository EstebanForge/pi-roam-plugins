// The artifacts plugin on a session's worker: the `artifact` tool, installed always in every conversation while the
// plugin is on, and — when the Artifacts settings thing says so — the drawings in answers and the pictures an answer
// shows. The tool is direct (the model calls it) and declares the artifact in the session's store through the server's
// `Artifacts` contract. Drawing in the chat is off by default: the nearest held settings thing's `drawInChat` decides
// whether the agent is told how to draw with `openui-lang` blocks.

import { appendedPath, contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { MachineUploads } from "@earendil-works/pi-roam/v1/worker/environments";
import {
	againWhen,
	SessionHarness,
	SessionSettings,
	shownText,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULTS } from "./config.ts";
import { ArtifactsSettingsKind } from "./contract.ts";
import { picturesGuide } from "./guide.ts";
import { AnswerOffers, offeredIn } from "./offers.ts";
import { PROMPT } from "./openui/prompt.ts";
import { artifactsPlugin } from "./plugin.ts";
import { artifactTool } from "./tools.ts";

/** The sections' tags in the prompt. */
const KEY = "visual_answers";
const PICTURES = "pictures_in_answers";

export default defineFacet((host, own) => {
	own.contribute(AnswerOffers, { offers: offeredIn });
	contribute(host, artifactsPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		const settings = part.registry(SessionSettings);
		const uploads = part.registry(MachineUploads);
		const runtime = part.registry(WorkerRuntime);
		thingHarness(part as never, ArtifactsSettingsKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			const drawInChat = read === undefined ? DEFAULTS.drawInChat : read.drawInChat.value;
			return {
				tools: [artifactTool(harness)],
				prompt: [
					// Drawings in answers: only when the settings thing turns them on. A subagent answers the main agent,
					// which reads words.
					...(drawInChat
						? [
								section(KEY, ({ conversationId, shown }) => {
									const now = settings.value;
									// Not known yet: what was shown last, so the provider's prompt cache is kept.
									if (!now?.known) return shownText(shown, KEY);
									return now.main === conversationKey(conversationId) ? PROMPT : undefined;
								}),
							]
						: []),
					// Pictures in answers: always, and only to the person's own conversation.
					section(PICTURES, async ({ conversationId, env, shown }, context) => {
						const now = settings.value;
						if (!now?.known) return shownText(shown, PICTURES);
						if (now.main !== conversationKey(conversationId)) return undefined;
						// The session's own folder of Pi's uploads: nothing clears it, and whoever may read the session may read it.
						const folder =
							env === undefined
								? undefined
								: await uploads.value
										.folder(env, context)
										.then((all) => appendedPath(all, runtime.value.session))
										.catch(() => undefined);
						return folder === undefined
							? (shownText(shown, PICTURES) ?? picturesGuide(undefined))
							: picturesGuide(folder);
					}),
				],
				// A setting change gives the part again, so the next request runs with the new value.
				again: read === undefined ? undefined : againWhen([read.drawInChat], (value) => value),
			};
		});
	});
});
