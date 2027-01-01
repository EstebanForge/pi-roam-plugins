import { existsSync } from "node:fs";
import { resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ArchiveTranscriptItem, ArchiveTranscriptResult } from "./contract.ts";

const CONVERSATIONS_TABLE = "pi.harness.durable:conversations";
const ENTRIES_TABLE = "pi.harness.durable:entries";
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_MAX_ENTRIES = 500;
const MAX_ITEM_CHARS = 16_000;

type ReadOptions = {
	readonly maxEntries?: number;
};

type EntryRow = {
	readonly id: number;
	readonly record: string;
};

type ContentPart = {
	readonly type?: unknown;
	readonly text?: unknown;
	readonly name?: unknown;
};

type ModelMessage = {
	readonly content?: unknown;
	readonly toolName?: unknown;
	readonly isError?: unknown;
	readonly timestamp?: unknown;
};

type DurableRecord = {
	readonly kind?: unknown;
	readonly data?: {
		readonly author?: {
			readonly name?: unknown;
		};
	};
	readonly model?: unknown;
};

export function isValidSessionId(sessionId: string): boolean {
	return SESSION_ID_PATTERN.test(sessionId);
}

/** Reads the root conversation transcript directly from a session worker's SQLite store, read-only. */
export function readArchivedTranscript(
	dataDir: string,
	sessionId: string,
	options: ReadOptions = {},
): ArchiveTranscriptResult {
	if (!isValidSessionId(sessionId)) {
		return { kind: "unavailable", reason: "invalid-id" };
	}

	const workersDir = resolve(dataDir, "workers");
	const storePath = resolve(workersDir, sessionId, "store.sqlite");
	if (!storePath.startsWith(`${workersDir}${sep}`)) {
		return { kind: "unavailable", reason: "invalid-id" };
	}
	if (!existsSync(storePath)) {
		return { kind: "unavailable", reason: "missing-store" };
	}

	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(storePath, { readOnly: true });
		if (!hasTable(db, CONVERSATIONS_TABLE) || !hasTable(db, ENTRIES_TABLE)) {
			return { kind: "unavailable", reason: "unsupported-schema" };
		}

		const root = db
			.prepare(
				`SELECT id FROM "${CONVERSATIONS_TABLE}" WHERE owner_conversation_id = 0 ORDER BY id ASC LIMIT 1`,
			)
			.get() as { id: number } | undefined;
		if (root === undefined) {
			return { kind: "unavailable", reason: "unsupported-schema" };
		}

		const rows = db
			.prepare(
				`SELECT id, record FROM "${ENTRIES_TABLE}" WHERE conversation_id = ? ORDER BY commit_seq ASC, id ASC`,
			)
			.all(root.id) as EntryRow[];

		const mapped: ArchiveTranscriptItem[] = [];
		for (const row of rows) {
			const item = mapEntry(row.id, row.record);
			if (item !== undefined) mapped.push(item);
		}

		const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
		const truncated = mapped.length > maxEntries;
		const items = truncated ? mapped.slice(mapped.length - maxEntries) : mapped;
		return { kind: "ok", items, truncated };
	} catch {
		return { kind: "unavailable", reason: "unsupported-schema" };
	} finally {
		db?.close();
	}
}

function hasTable(db: DatabaseSync, name: string): boolean {
	const row = db
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1")
		.get(name);
	return row !== undefined;
}

function mapEntry(id: number, raw: string): ArchiveTranscriptItem | undefined {
	let record: DurableRecord;
	try {
		record = JSON.parse(raw) as DurableRecord;
	} catch {
		return undefined;
	}

	const model = Array.isArray(record.model) ? (record.model[0] as ModelMessage | undefined) : undefined;
	if (model === undefined) return undefined;
	const at = typeof model.timestamp === "number" ? model.timestamp : undefined;

	if (record.kind === "pi.harness.input" || record.kind === "pi.user") {
		const text = extractText(model.content);
		if (text === "") return undefined;
		const author = typeof record.data?.author?.name === "string" ? record.data.author.name : undefined;
		return {
			id,
			role: "user",
			text: capText(text),
			...(author === undefined ? {} : { author }),
			...(at === undefined ? {} : { at }),
		};
	}

	if (record.kind === "pi.assistant") {
		const parts = Array.isArray(model.content) ? (model.content as ContentPart[]) : [];
		const textParts: string[] = [];
		const toolCalls: string[] = [];
		for (const part of parts) {
			if (part.type === "text" && typeof part.text === "string" && part.text.trim() !== "") {
				textParts.push(part.text);
			} else if (part.type === "toolCall" && typeof part.name === "string") {
				toolCalls.push(`[tool call: ${part.name}]`);
			}
		}
		const combined = [...textParts, ...toolCalls].join("\n").trim();
		if (combined === "") return undefined;
		return {
			id,
			role: "assistant",
			text: capText(combined),
			...(at === undefined ? {} : { at }),
		};
	}

	if (record.kind === "pi.tool-result") {
		const text = extractText(model.content);
		const toolName = typeof model.toolName === "string" ? model.toolName : undefined;
		const isError = model.isError === true;
		if (text === "" && toolName === undefined) return undefined;
		return {
			id,
			role: "tool",
			text: capText(text),
			...(toolName === undefined ? {} : { toolName }),
			isError,
			...(at === undefined ? {} : { at }),
		};
	}

	return undefined;
}

function extractText(content: unknown): string {
	if (typeof content === "string") return content.trim();
	if (!Array.isArray(content)) return "";
	const out: string[] = [];
	for (const part of content as ContentPart[]) {
		if (part.type === "text" && typeof part.text === "string" && part.text !== "") {
			out.push(part.text);
		}
	}
	return out.join("\n").trim();
}

function capText(text: string): string {
	if (text.length <= MAX_ITEM_CHARS) return text;
	return `${text.slice(0, MAX_ITEM_CHARS)}\n… (truncated)`;
}
