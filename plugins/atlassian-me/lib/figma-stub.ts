// Stand-in for @pi-stef/figma, which this port does not carry: Figma context is reported as not configured, so the
// story context still resolves Jira and Confluence links and lists Figma links as inaccessible.

export class FigmaAuthorization {
	getConfig(): { apiToken?: string } {
		return {};
	}
}

export async function buildFigmaContextForMode(_params?: unknown): Promise<never> {
	throw new Error("Figma context is not available in this plugin.");
}

export function renderFigmaContext(_details?: unknown, _format?: string): string {
	return "";
}
