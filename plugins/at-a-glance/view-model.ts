import type { ChildRow, EpochMs, RequestId, SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { homePath } from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf } from "@earendil-works/pi-roam/v1/web/sessions";

export type SessionListRow = SelectionRow<WorkspaceId>;

export type GroupedSessions = {
	readonly active: readonly SessionListRow[];
	readonly unread: readonly SessionListRow[];
	readonly recent: readonly SessionListRow[];
};

export function dedupeSections(input: {
	readonly active: readonly SessionListRow[];
	readonly unread: readonly SessionListRow[];
	readonly recent: readonly SessionListRow[];
}): GroupedSessions {
	const seen = new Set<WorkspaceId>();
	const active: SessionListRow[] = [];
	const unread: SessionListRow[] = [];
	const recent: SessionListRow[] = [];
	for (const row of input.active) {
		if (seen.has(row.row)) continue;
		seen.add(row.row);
		active.push(row);
	}
	for (const row of input.unread) {
		if (seen.has(row.row)) continue;
		seen.add(row.row);
		unread.push(row);
	}
	for (const row of input.recent) {
		if (seen.has(row.row)) continue;
		seen.add(row.row);
		recent.push(row);
	}
	return { active, unread, recent };
}

export function matchesQuery(row: SessionListRow, query: string): boolean {
	const needle = query.trim().toLowerCase();
	if (needle === "") return true;
	const status = markOf(row);
	const reason = reasonOf(row)?.toLowerCase() ?? "";
	return row.name.toLowerCase().includes(needle) || status.includes(needle) || reason.includes(needle);
}

export function sessionCodingDestination() {
	return { kind: "app", app: CodingApp } as const;
}

export function sessionTarget(workspace: WorkspaceId) {
	return { kind: "workspace", workspace } as const;
}

export function inboxHref(): string {
	return homePath(["~inbox"], CodingApp);
}

export function inboxRequestHref(request: RequestId): string {
	return homePath(["~inbox", request], CodingApp);
}

/** A session row's status, for the Coding rail drawer's rows and the lists alike (the host's `markOf` rule). */
export type RailStatus = "failed" | "working" | "unread" | "idle";

/** A rail child's status and failure reason; an inert or absent row is idle. */
export function railStatusOf(child: ChildRow): { readonly status: RailStatus; readonly reason: string | undefined } {
	if (child.presence.kind !== "present") return { status: "idle", reason: undefined };
	return { status: markOf(child.presence), reason: reasonOf(child.presence) };
}

function childTouchedAt(child: ChildRow): EpochMs {
	return child.presence.kind === "present" ? child.presence.touchedAt : (0 as EpochMs);
}

/** The rail's children in their order: sessions newest first, then places by name. */
export function sortRailChildren(rows: readonly ChildRow[]): readonly ChildRow[] {
	const sessions: ChildRow[] = [];
	const places: ChildRow[] = [];
	for (const row of rows) {
		if (row.kind === SessionWorkspace.name) sessions.push(row);
		else places.push(row);
	}
	sessions.sort((a, b) => childTouchedAt(b) - childTouchedAt(a));
	places.sort((a, b) => a.name.localeCompare(b.name));
	return [...sessions, ...places];
}

/** What a session list's hold says: the kind and, when ready, its rows. */
export type ListHold = {
	readonly kind: "loading" | "unavailable" | "failed" | "ready";
	readonly rows?: readonly SessionListRow[];
};

/** What the inbox hold says: the kind and, when ready, the actionable request count. */
export type InboxHold = {
	readonly kind: "loading" | "unavailable" | "failed" | "ready";
	readonly count?: number;
};

/** Everything the at-a-glance page derives from its holds and the search query, decided here and rendered by the views. */
export type PageState = {
	readonly grouped: GroupedSessions;
	readonly filtered: GroupedSessions;
	readonly hasQuery: boolean;
	readonly totalMatches: number;
	readonly needsYouCount: number;
	readonly hasFailed: boolean;
	readonly allCaughtUp: boolean;
	readonly inboxHasIssue: boolean;
	readonly activeHasIssue: boolean;
	readonly unreadHasIssue: boolean;
};

/** Derives the page's sections, counts and flags from the three session holds, the inbox hold and the query. */
export function pageState(input: {
	readonly active: ListHold;
	readonly unread: ListHold;
	readonly recent: ListHold;
	readonly inbox: InboxHold;
	readonly query: string;
}): PageState {
	const { active, unread, recent, inbox, query } = input;
	const grouped = dedupeSections({
		active: active.kind === "ready" ? (active.rows ?? []) : [],
		unread: unread.kind === "ready" ? (unread.rows ?? []) : [],
		recent: recent.kind === "ready" ? (recent.rows ?? []) : [],
	});
	const hasQuery = query.trim() !== "";
	const filtered: GroupedSessions = hasQuery
		? {
				active: grouped.active.filter((row) => matchesQuery(row, query)),
				unread: grouped.unread.filter((row) => matchesQuery(row, query)),
				recent: grouped.recent.filter((row) => matchesQuery(row, query)),
			}
		: grouped;
	const totalMatches = filtered.active.length + filtered.unread.length + filtered.recent.length;
	const needsYouCount = inbox.kind === "ready" ? (inbox.count ?? 0) : 0;
	const hasFailed = grouped.active.some((row) => markOf(row) === "failed");
	const allReady = (inbox.kind === "ready" || inbox.kind === "unavailable") && active.kind === "ready" && unread.kind === "ready";
	return {
		grouped,
		filtered,
		hasQuery,
		totalMatches,
		needsYouCount,
		hasFailed,
		allCaughtUp: !hasQuery && allReady && needsYouCount === 0 && grouped.active.length === 0 && grouped.unread.length === 0,
		inboxHasIssue: inbox.kind === "failed",
		activeHasIssue: active.kind === "failed",
		unreadHasIssue: unread.kind === "failed",
	};
}
