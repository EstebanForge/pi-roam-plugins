// The session auto name settings' defaults and the `provider/id` model parser. The settings' shape lives in contract.ts.

import type { AutoNameStyle, AutoNameThinking, AutoNameTrigger, SessionAutoNameSettings } from "./contract.ts";

export type { AutoNameStyle, AutoNameThinking, AutoNameTrigger, SessionAutoNameSettings } from "./contract.ts";
export { STYLES, THINKING_LEVELS, TRIGGERS } from "./contract.ts";

export const DEFAULTS: SessionAutoNameSettings = {
	enabled: true,
	trigger: "first-reply",
	model: "",
	thinking: "off",
	style: "natural",
	language: "en",
	reRenameEveryNTurns: 0,
	maxLength: 100,
};

/** `provider/id` as `{ provider, id }`; undefined when empty or malformed. */
export function parseModel(text: string): { provider: string; id: string } | undefined {
	const slash = text.indexOf("/");
	if (slash <= 0 || slash === text.length - 1) return undefined;
	return { provider: text.slice(0, slash), id: text.slice(slash + 1) };
}
