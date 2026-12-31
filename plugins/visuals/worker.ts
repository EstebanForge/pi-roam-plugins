// The visuals on a session's worker: the agent people talk to is told how to draw and
// how to show a picture in its answers.
import { appendedPath, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { defineExtension, section, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { MachineUploads } from "@earendil-works/pi-roam/v1/worker/environments";
import { HarnessPlugins, SessionSettings, shownText } from "@earendil-works/pi-roam/v1/worker/harness";
import { picturesGuide } from "./guide.ts";
import { AnswerOffers, offeredIn } from "./offers.ts";
import { PROMPT } from "./openui/prompt.ts";
import { visualsPlugin } from "./plugin.ts";

/** The sections' tags in the prompt. */
const KEY = "visual_answers";
const PICTURES = "pictures_in_answers";

export default defineFacet((host, own) => {
	own.contribute(AnswerOffers, { offers: offeredIn });
	contribute(host, visualsPlugin.id("drawing"), (self) => {
		const settings = self.registry(SessionSettings);
		const uploads = self.registry(MachineUploads);
		const runtime = self.registry(WorkerRuntime);
		self.contribute(HarnessPlugins, [
			defineExtension({
				name: visualsPlugin.id("drawing"),
				sections: [
					section(KEY, ({ conversationId, shown }) => {
						const now = settings.value;
						// Not known yet: what was shown last, so the provider's prompt cache is kept.
						if (!now?.known) return shownText(shown, KEY);
						// A subagent answers the main agent, which reads words.
						return now.main === conversationKey(conversationId) ? PROMPT : undefined;
					}),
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
			}),
		]);
	});
});
