// Atlassian auth: basic auth from the environment only (ATLASSIAN_BASE_URL or ATLASSIAN_DOMAIN, ATLASSIAN_EMAIL,
// ATLASSIAN_API_TOKEN). The pi extension also read a config file through @pi-stef/paths; this port reads env only.

export interface AtlassianConfig {
	baseUrl: string;
	email: string;
	apiToken: string;
}

const ENV_KEYS = ["ATLASSIAN_BASE_URL", "ATLASSIAN_DOMAIN", "ATLASSIAN_EMAIL", "ATLASSIAN_API_TOKEN"] as const;

export class AtlassianAuth {
	private config: AtlassianConfig | null = null;

	getConfig(): AtlassianConfig {
		if (this.config) return this.config;
		const baseUrlOrDomain = process.env.ATLASSIAN_BASE_URL ?? process.env.ATLASSIAN_DOMAIN;
		const email = process.env.ATLASSIAN_EMAIL;
		const apiToken = process.env.ATLASSIAN_API_TOKEN;
		if (!baseUrlOrDomain || !email || !apiToken) {
			throw new Error(
				`Atlassian credentials not found. Set ${ENV_KEYS.join(", ")} with either ATLASSIAN_BASE_URL or ATLASSIAN_DOMAIN.`,
			);
		}
		const config = { baseUrl: normalizeBaseUrl(baseUrlOrDomain), email, apiToken };
		if (!/^https?:\/\/[^\s/]+/i.test(config.baseUrl)) {
			throw new Error(`Atlassian base URL is not a URL: ${baseUrlOrDomain}`);
		}
		this.config = config;
		return config;
	}

	getAuthHeader(): string {
		const { email, apiToken } = this.getConfig();
		return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
	}
}

export function normalizeBaseUrl(baseUrlOrDomain: string): string {
	const trimmed = baseUrlOrDomain.trim().replace(/\/+$/, "");
	if (/^https?:\/\//i.test(trimmed)) return trimmed;
	return `https://${trimmed}`;
}
