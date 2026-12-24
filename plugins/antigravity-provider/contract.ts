import { EpochMs, editor, obj, oneOf, str, type Static } from "@earendil-works/pi-roam/v1";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { messages } from "./messages.ts";
import { antigravityPlugin } from "./plugin.ts";

export const CliStatus = obj({
	state: oneOf("checking", "ready", "missing", "loggedOut", "unknown"),
	detail: str(),
});
export type CliStatus = Static<typeof CliStatus>;

export const About = obj({
	version: str(),
	checkedAt: EpochMs,
});
export type About = Static<typeof About>;

export const AntigravityModels = antigravityPlugin.thing("models", {
	implements: ModelProvider,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		cli: CliStatus,
		about: About,
		command: str(),
	},
	ticks: {
		inspect: { label: messages.message("tickInspect"), gives: ["command"] },
	},
	input: obj({}),
});
