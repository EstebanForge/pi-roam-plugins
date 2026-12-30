import assert from "node:assert/strict";
import test, { describe } from "node:test";
import type { EpochMs, KindName, RequestId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ActiveSessions, AtAGlanceApp, AtAGlanceBoard, BoardView, RecentSessions, UnreadSessions } from "../contract.ts";
import {
	dedupeSections,
	inboxHref,
	inboxRequestHref,
	matchesQuery,
	pageState,
	type SessionListRow,
	sessionCodingDestination,
	sessionTarget,
} from "../view-model.ts";

function makeRow(
	id: string,
	name: string,
	overrides: Partial<SessionListRow> = {},
): SessionListRow {
	return {
		row: id as WorkspaceId,
		kind: SessionWorkspace.name as KindName,
		name,
		parent: "pi-root" as WorkspaceId,
		touchedAt: 1_000 as EpochMs,
		attention: "none",
		summary: { run: "idle", busy: 0, answeredAt: 500, main: "1" },
		marks: {},
		g: "",
		m1: false,
		n1: 0,
		s1: "",
		m2: false,
		n2: 0,
		s2: "",
		t: "",
		...overrides,
	};
}

test("the board thing and view are the host the app redirects into", () => {
	assert.equal(AtAGlanceBoard.name, "estebanforge.ataglance.board");
	assert.equal(AtAGlanceBoard.kind, "thing");
	assert.equal(BoardView, "estebanforge.ataglance.board");
});

test("selection contracts target sessions below root sorted newest first", () => {
	assert.equal(AtAGlanceApp, "estebanforge.ataglance.app");
	for (const selection of [ActiveSessions, UnreadSessions, RecentSessions]) {
		assert.deepEqual(selection.spec.rows, { kind: "kinds", kinds: [SessionWorkspace.name] });
		assert.equal(selection.spec.depth, "below");
		assert.deepEqual(selection.spec.sort, [{ by: "touchedAt", dir: "desc" }]);
	}
	assert.deepEqual(ActiveSessions.spec.where, { op: "attention", values: ["failed", "working"] });
	assert.deepEqual(UnreadSessions.spec.where, {
		op: "before",
		mark: ReadAt.name,
		field: "summary.answeredAt",
	});
	assert.equal(RecentSessions.spec.where, undefined);
});

test("dedupeSections keeps highest-priority section for duplicate sessions", () => {
	const s1 = makeRow("s1", "Working chat", { attention: "working" });
	const s2 = makeRow("s2", "Unread chat", {
		summary: { run: "idle", busy: 0, answeredAt: 900, main: "1" },
		marks: { [ReadAt.name]: 100 },
	});
	const s3 = makeRow("s3", "Recent chat");

	const grouped = dedupeSections({
		active: [s1, s1],
		unread: [s1, s2, s2],
		recent: [s1, s2, s3, s3],
	});

	assert.deepEqual(
		grouped.active.map((row) => row.row),
		["s1"],
	);
	assert.deepEqual(
		grouped.unread.map((row) => row.row),
		["s2"],
	);
	assert.deepEqual(
		grouped.recent.map((row) => row.row),
		["s3"],
	);
});

test("matchesQuery matches session name, derived status, and failure reason", () => {
	const failed = makeRow("s1", "Deploy fix", {
		attention: "failed",
		summary: { run: "failed", reason: "rate_limit", busy: 0, answeredAt: 0, main: "1" },
	});
	const unread = makeRow("s2", "Inbox UI", {
		summary: { run: "idle", busy: 0, answeredAt: 900, main: "1" },
		marks: { [ReadAt.name]: 100 },
	});
	const idle = makeRow("s3", "Notes");

	assert.equal(matchesQuery(failed, ""), true);
	assert.equal(matchesQuery(failed, "   "), true);
	assert.equal(matchesQuery(failed, "deploy"), true);
	assert.equal(matchesQuery(failed, "FAILED"), true);
	assert.equal(matchesQuery(failed, "rate_limit"), true);
	assert.equal(matchesQuery(unread, "unread"), true);
	assert.equal(matchesQuery(idle, "idle"), true);
	assert.equal(matchesQuery(idle, "working"), false);
	assert.equal(matchesQuery(failed, "missing"), false);
});

test("routing helpers target Coding workspaces and Inbox routes", () => {
	assert.deepEqual(sessionTarget("sess-1" as WorkspaceId), {
		kind: "workspace",
		workspace: "sess-1",
	});
	assert.deepEqual(sessionCodingDestination(), {
		kind: "app",
		app: CodingApp,
	});

	const inboxUrl = inboxHref();
	assert.match(inboxUrl, /~inbox/);
	assert.match(inboxUrl, new RegExp(`app=${CodingApp}`));

	const reqUrl = inboxRequestHref("req-9" as RequestId);
	assert.match(reqUrl, /~inbox\/req-9/);
	assert.match(reqUrl, new RegExp(`app=${CodingApp}`));
});

describe("view-model derivations", () => {
	test("derives the page sections, counts and flags", () => {
		const active = makeRow("a1", "Active", { attention: "working" });
		const unread = makeRow("u1", "Unread", { summary: { run: "idle", busy: 0, answeredAt: 900, main: "1" }, marks: { [ReadAt.name]: 500 } });
		const recent = makeRow("r1", "Recent", {});
		const base = {
			active: { kind: "ready" as const, rows: [active] },
			unread: { kind: "ready" as const, rows: [unread, active] },
			recent: { kind: "ready" as const, rows: [recent, active] },
			inbox: { kind: "ready" as const, count: 0 },
			query: "",
		};
		const state = pageState(base);
		assert.deepEqual(state.grouped.active.map((row) => row.row), ["a1"]);
		assert.deepEqual(state.grouped.unread.map((row) => row.row), ["u1"]);
		assert.deepEqual(state.grouped.recent.map((row) => row.row), ["r1"]);
		assert.equal(state.totalMatches, 3);
		assert.equal(state.allCaughtUp, false);
		assert.equal(state.hasFailed, false);

		const filtered = pageState({ ...base, query: "unread" });
		assert.equal(filtered.hasQuery, true);
		assert.deepEqual(filtered.filtered.active, []);
		assert.deepEqual(filtered.filtered.unread.map((row) => row.row), ["u1"]);
		assert.equal(filtered.totalMatches, 1);
		assert.equal(filtered.allCaughtUp, false);

		const caughtUp = pageState({
			active: { kind: "ready", rows: [] },
			unread: { kind: "ready", rows: [] },
			recent: { kind: "ready", rows: [recent] },
			inbox: { kind: "unavailable" },
			query: "",
		});
		assert.equal(caughtUp.allCaughtUp, true);
		assert.equal(caughtUp.needsYouCount, 0);

		const waiting = pageState({ ...base, inbox: { kind: "ready", count: 2 } });
		assert.equal(waiting.needsYouCount, 2);
		assert.equal(waiting.allCaughtUp, false);
		assert.equal(pageState({ ...base, active: { kind: "failed" }, inbox: { kind: "failed" } }).activeHasIssue, true);
		assert.equal(pageState({ ...base, inbox: { kind: "failed" } }).inboxHasIssue, true);
	});
});
