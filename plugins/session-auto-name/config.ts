// The session auto name settings and their defaults.

export const TRIGGERS = ["first-reply", "first-input"] as const;
export const STYLES = ["natural", "slug", "topic-project"] as const;
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type AutoNameTrigger = (typeof TRIGGERS)[number];
export type AutoNameStyle = (typeof STYLES)[number];
export type AutoNameThinking = (typeof THINKING_LEVELS)[number];

export interface SessionAutoNameSettings {
	enabled: boolean;
	trigger: AutoNameTrigger;
	/** The naming model as `provider/id`; "" uses the session's model. */
	model: string;
	thinking: AutoNameThinking;
	style: AutoNameStyle;
	/** BCP-47 output language tag. */
	language: string;
	/** Re-name every N answered runs (0 = never). Only a name this plugin set is replaced. */
	reRenameEveryNTurns: number;
	maxLength: number;
}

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
