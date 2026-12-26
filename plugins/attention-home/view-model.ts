import type { RequestId, SelectionRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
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
