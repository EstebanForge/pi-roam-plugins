// Defaults and parsing for the observational memory settings: the values live in the `Observational memory` settings
// thing (seeded in Pi, editable in Settings), not in a file.

export type ObservationalSettings = {
	observeAfterTokens: number;
	reflectAfterTokens: number;
	observationsPoolMaxTokens: number;
	observationsPoolTargetTokens: number;
	agentMaxTokens: number;
	passive: boolean;
	/** The memory agents' model as `provider/id`; "" uses the session's model. */
	model: string;
};

export const DEFAULTS: ObservationalSettings = {
	observeAfterTokens: 10_000,
	reflectAfterTokens: 20_000,
	observationsPoolMaxTokens: 20_000,
	observationsPoolTargetTokens: 10_000,
	agentMaxTokens: 32_000,
	passive: false,
	model: "",
};

/** `provider/id` as `{ provider, id }`; undefined when empty or malformed. */
export function parseModel(text: string): { provider: string; id: string } | undefined {
	const slash = text.indexOf("/");
	if (slash <= 0 || slash === text.length - 1) return undefined;
	return { provider: text.slice(0, slash), id: text.slice(slash + 1) };
}
