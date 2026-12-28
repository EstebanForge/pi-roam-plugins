// The browser URL of an Atlassian write's result, derived from the configured base URL and the call's arguments or
// response. Only writes whose result has an obvious page get one; the rest show their success line alone.

import { normalizeBaseUrl } from "./auth/AtlassianAuth.ts";

type Rec = Record<string, unknown>;

function rec(value: unknown): Rec | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined;
}

function str(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

function firstString(value: unknown): string | undefined {
	if (!Array.isArray(value)) return undefined;
	for (const item of value) {
		const found = str(item);
		if (found !== undefined) return found;
	}
	return undefined;
}

function baseUrl(): string | undefined {
	const raw = process.env.ATLASSIAN_BASE_URL ?? process.env.ATLASSIAN_DOMAIN;
	if (raw === undefined || raw.trim() === "") return undefined;
	const url = normalizeBaseUrl(raw);
	return /^https?:\/\/[^\s/]+/i.test(url) ? url : undefined;
}

function firstIssueKey(result: Rec | undefined): string | undefined {
	const issues = result?.issues;
	if (!Array.isArray(issues)) return undefined;
	for (const issue of issues) {
		const key = str(rec(issue)?.key);
		if (key !== undefined) return key;
	}
	return undefined;
}

function issueKeyOf(params: Rec, result: Rec | undefined): string | undefined {
	return (
		str(result?.key) ??
		firstIssueKey(result) ??
		str(params.issueIdOrKey) ??
		str(params.inwardIssueKey) ??
		firstString(params.issueKeys) ??
		str(params.epicIdOrKey) ??
		firstString(params.issues) ??
		str(params.issueKey)
	);
}

/** The browser URL for a Jira or Confluence write, or undefined when the tool's result has no single page. */
export function atlassianWebUrl(name: string, args: unknown, result: unknown): string | undefined {
	const base = baseUrl();
	if (base === undefined) return undefined;
	const params = rec(args) ?? {};
	const res = rec(result);

	if (name.startsWith("jira_")) {
		if (name === "jira_create_board" || name === "jira_update_board") {
			const boardId = num(res?.id) ?? num(params.boardId);
			return boardId === undefined ? undefined : `${base}/secure/RapidBoard.jspa?rapidView=${boardId}`;
		}
		if (name === "jira_delete_board" || name === "jira_delete_issue" || name === "jira_delete_sprint" || name === "jira_remove_issue_link") {
			// The thing is gone: a link would 404, so the card shows only the success line.
			return undefined;
		}
		const key = issueKeyOf(params, res);
		if (key === undefined) return undefined;
		if (name === "jira_add_comment") {
			const commentId = str(res?.id);
			return `${base}/browse/${encodeURIComponent(key)}${commentId === undefined ? "" : `?focusedCommentId=${encodeURIComponent(commentId)}`}`;
		}
		return `${base}/browse/${encodeURIComponent(key)}`;
	}

	if (name.startsWith("confluence_")) {
		if (name === "confluence_delete_page") return undefined;
		const pageId = str(res?.id) ?? str(params.pageId);
		if (pageId === undefined) return undefined;
		const webui = str(rec(res?._links)?.webui);
		if (webui !== undefined && webui.startsWith("/")) {
			return base.endsWith("/wiki") ? `${base}${webui}` : `${base}/wiki${webui}`;
		}
		return `${base}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(pageId)}`;
	}

	return undefined;
}
