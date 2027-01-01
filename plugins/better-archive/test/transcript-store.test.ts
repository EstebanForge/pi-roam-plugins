import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, it } from "node:test";
import { readArchivedTranscript } from "../transcript-store.ts";

const SESSION_ID = "01a2a5a2-8377-7762-8d04-50d2ff0179af";
const tempDirs: string[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "better-archive-test-"));
	tempDirs.push(dir);
	return dir;
}

function createStore(dataDir: string, sessionId: string, setup: (db: DatabaseSync) => void): void {
	const dir = join(dataDir, "workers", sessionId);
	mkdirSync(dir, { recursive: true });
	const db = new DatabaseSync(join(dir, "store.sqlite"));
	try {
		setup(db);
	} finally {
		db.close();
	}
}

function createDurableTables(db: DatabaseSync): void {
	db.exec(`
		CREATE TABLE "pi.harness.durable:conversations" (
			"id" INTEGER NOT NULL PRIMARY KEY,
			"owner_conversation_id" INTEGER NOT NULL,
			"owner_task_id" INTEGER NOT NULL,
			"record" TEXT NOT NULL
		) STRICT;
		CREATE TABLE "pi.harness.durable:entries" (
			"id" INTEGER NOT NULL PRIMARY KEY,
			"conversation_id" INTEGER NOT NULL,
			"commit_seq" INTEGER NOT NULL,
			"record" TEXT NOT NULL
		) STRICT;
	`);
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
	}
});

describe("readArchivedTranscript", () => {
	it("rejects invalid session ids and traversal attempts", () => {
		const dataDir = makeTempDir();
		assert.deepEqual(readArchivedTranscript(dataDir, "../server"), {
			kind: "unavailable",
			reason: "invalid-id",
		});
		assert.deepEqual(readArchivedTranscript(dataDir, "not-a-uuid"), {
			kind: "unavailable",
			reason: "invalid-id",
		});
	});

	it("reports missing store file", () => {
		const dataDir = makeTempDir();
		assert.deepEqual(readArchivedTranscript(dataDir, SESSION_ID), {
			kind: "unavailable",
			reason: "missing-store",
		});
	});

	it("reports unsupported schema when durable tables are absent", () => {
		const dataDir = makeTempDir();
		createStore(dataDir, SESSION_ID, (db) => {
			db.exec("CREATE TABLE other (id INTEGER PRIMARY KEY) STRICT;");
		});
		assert.deepEqual(readArchivedTranscript(dataDir, SESSION_ID), {
			kind: "unavailable",
			reason: "unsupported-schema",
		});
	});

	it("maps root conversation entries in commit order and omits internal/thinking entries", () => {
		const dataDir = makeTempDir();
		createStore(dataDir, SESSION_ID, (db) => {
			createDurableTables(db);
			const insertConv = db.prepare(
				`INSERT INTO "pi.harness.durable:conversations" (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)`,
			);
			insertConv.run(1, 0, 0, JSON.stringify({ id: 1 }));
			insertConv.run(2, 1, 10, JSON.stringify({ id: 2 }));

			const insertEntry = db.prepare(
				`INSERT INTO "pi.harness.durable:entries" (id, conversation_id, commit_seq, record) VALUES (?, ?, ?, ?)`,
			);
			insertEntry.run(
				10,
				1,
				1,
				JSON.stringify({
					kind: "pi.system",
					model: [{ role: "system", content: "secret system prompt", timestamp: 100 }],
				}),
			);
			insertEntry.run(
				11,
				1,
				2,
				JSON.stringify({
					kind: "pi.harness.input",
					data: { author: { kind: "person", person: "p1", name: "Esteban" } },
					model: [{ role: "user", content: [{ type: "text", text: "Hello archived" }], timestamp: 200 }],
				}),
			);
			insertEntry.run(
				12,
				2,
				3,
				JSON.stringify({
					kind: "pi.assistant",
					model: [{ role: "assistant", content: [{ type: "text", text: "Subagent message" }], timestamp: 250 }],
				}),
			);
			insertEntry.run(
				13,
				1,
				4,
				JSON.stringify({
					kind: "pi.assistant",
					model: [
						{
							role: "assistant",
							content: [
								{ type: "thinking", thinking: "hidden thoughts" },
								{ type: "toolCall", id: "c1", name: "bash", arguments: {} },
								{ type: "text", text: "Checking now." },
							],
							timestamp: 300,
						},
					],
				}),
			);
			insertEntry.run(
				14,
				1,
				5,
				JSON.stringify({
					kind: "pi.tool-result",
					model: [
						{
							role: "toolResult",
							toolName: "bash",
							isError: false,
							content: [{ type: "text", text: "ok" }],
							timestamp: 400,
						},
					],
				}),
			);
		});

		const result = readArchivedTranscript(dataDir, SESSION_ID);
		assert.equal(result.kind, "ok");
		if (result.kind !== "ok") return;
		assert.equal(result.truncated, false);
		assert.deepEqual(result.items, [
			{ id: 11, role: "user", text: "Hello archived", author: "Esteban", at: 200 },
			{ id: 13, role: "assistant", text: "Checking now.\n[tool call: bash]", at: 300 },
			{ id: 14, role: "tool", text: "ok", toolName: "bash", isError: false, at: 400 },
		]);
	});

	it("truncates to the newest entries when over maxEntries", () => {
		const dataDir = makeTempDir();
		createStore(dataDir, SESSION_ID, (db) => {
			createDurableTables(db);
			db.prepare(
				`INSERT INTO "pi.harness.durable:conversations" (id, owner_conversation_id, owner_task_id, record) VALUES (1, 0, 0, '{}')`,
			).run();
			const insertEntry = db.prepare(
				`INSERT INTO "pi.harness.durable:entries" (id, conversation_id, commit_seq, record) VALUES (?, 1, ?, ?)`,
			);
			for (let i = 1; i <= 5; i++) {
				insertEntry.run(
					i,
					i,
					JSON.stringify({
						kind: "pi.harness.input",
						model: [{ role: "user", content: [{ type: "text", text: `msg ${i}` }], timestamp: i * 10 }],
					}),
				);
			}
		});

		const result = readArchivedTranscript(dataDir, SESSION_ID, { maxEntries: 2 });
		assert.equal(result.kind, "ok");
		if (result.kind !== "ok") return;
		assert.equal(result.truncated, true);
		assert.deepEqual(
			result.items.map((item) => item.text),
			["msg 4", "msg 5"],
		);
	});
});
