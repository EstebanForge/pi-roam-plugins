// Pure parsing of a write tool's result: the success line a person reads and the URL of the resource it made or
// changed. Kept free of React and CSS so the worker side and the tests import it with the gate.

export type ApprovalResultDetails = {
	readonly url?: string;
	readonly message?: string;
};

export type ParsedApprovalResult = {
	readonly message: string;
	readonly url?: string;
};

const URL_LINE = /^\s*url:\s*(\S+)\s*$/i;
const URL_INLINE = /\burl:\s*(https?:\/\/\S+)/i;
const ANY_URL = /https?:\/\/[^\s)>"'`]+/;

function httpUrl(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim().replace(/[.,;:]+$/, "");
	return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : undefined;
}

function detailsOf(details: unknown): ApprovalResultDetails | undefined {
	if (typeof details !== "object" || details === null) return undefined;
	const record = details as Record<string, unknown>;
	const url = httpUrl(record.url);
	const message = typeof record.message === "string" && record.message.trim() !== "" ? record.message.trim() : undefined;
	if (url === undefined && message === undefined) return undefined;
	return { ...(url === undefined ? {} : { url }), ...(message === undefined ? {} : { message }) };
}

/** Removes the url (and its `url:` label) from the output text, leaving the success line a person reads. */
function messageFromOutput(output: string, url: string | undefined): string {
	const lines: string[] = [];
	for (const raw of output.split("\n")) {
		if (url !== undefined) {
			if (URL_LINE.test(raw)) continue;
			const withoutUrl = raw.split(url).join("").replace(/\burl:\s*/i, "");
			const cleaned = withoutUrl.replace(/\s{2,}/g, " ").replace(/[\s:]+$/, "");
			if (cleaned.trim() !== "") lines.push(cleaned.trimEnd());
			continue;
		}
		if (raw.trim() !== "") lines.push(raw.trimEnd());
	}
	return lines.join("\n").trim();
}

/** The message and URL a write tool's result carries, from its details first, else its output text. */
export function parseApprovalResult(output: string, details?: unknown): ParsedApprovalResult | undefined {
	const fromDetails = detailsOf(details);
	const url =
		fromDetails?.url ?? URL_LINE.exec(output)?.[1] ?? URL_INLINE.exec(output)?.[1] ?? ANY_URL.exec(output)?.[0];
	const message = fromDetails?.message ?? messageFromOutput(output, url);
	if (message === "" && url === undefined) return undefined;
	return { message: message === "" ? "Done" : message, ...(url === undefined ? {} : { url }) };
}
