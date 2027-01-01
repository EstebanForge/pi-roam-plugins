// The ACP sessions a worker can go on with after a restart, kept per Pi session and adapter in the worker's own
// directory, with the folder the agent was started in. Records nobody went on with for a week are pruned.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** One ACP session as it stands after a completed turn, to go on from after a restart. */
export type SavedSession = {
	readonly acpSessionId: string;
	readonly cwd: string;
	/** How many transcript messages the session was last sent, and the last one's timestamp. */
	readonly messageCount: number;
	readonly lastTimestamp: number;
	readonly updatedAt: number;
};

const SESSIONS = "acp-sessions";
const CWDS = "acp-cwd";
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/** A name for `sessionId` under `adapterName`: files and folders take it. */
export function sessionKey(adapterName: string, sessionId: string): string {
	const name =
		adapterName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "") || "agent";
	return `${name}-${createHash("sha256").update(sessionId).digest("hex").slice(0, 24)}`;
}

export function savedPath(stateDir: string, key: string): string {
	return path.join(stateDir, SESSIONS, `${key}.json`);
}

/** The folder the agent is started in for `key`: stable across restarts, so a resumed session finds its files. */
export function sessionCwd(stateDir: string, key: string): string {
	const dir = path.join(stateDir, CWDS, key);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	// Refresh mtime so pruneSaved does not treat an active reused folder without a record yet as a week-old orphan.
	const now = new Date();
	fs.utimesSync(dir, now, now);
	return dir;
}

export function readSaved(stateDir: string, key: string): SavedSession | undefined {
	try {
		const raw = JSON.parse(fs.readFileSync(savedPath(stateDir, key), "utf8")) as Partial<SavedSession>;
		if (
			typeof raw.acpSessionId !== "string" ||
			raw.acpSessionId === "" ||
			typeof raw.cwd !== "string" ||
			typeof raw.messageCount !== "number" ||
			typeof raw.lastTimestamp !== "number" ||
			typeof raw.updatedAt !== "number"
		)
			return undefined;
		return {
			acpSessionId: raw.acpSessionId,
			cwd: raw.cwd,
			messageCount: raw.messageCount,
			lastTimestamp: raw.lastTimestamp,
			updatedAt: raw.updatedAt,
		};
	} catch {
		return undefined;
	}
}

export async function writeSaved(stateDir: string, key: string, session: SavedSession): Promise<void> {
	const file = savedPath(stateDir, key);
	await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
	const part = `${file}.${process.pid}.${Date.now()}.part`;
	await fs.promises.writeFile(part, JSON.stringify(session), { mode: 0o600 });
	await fs.promises.rename(part, file);
}

/** Removes only `key`'s saved record, keeping its folder for the replacement session. */
export function invalidateSaved(stateDir: string, key: string): void {
	try {
		fs.rmSync(savedPath(stateDir, key), { force: true });
	} catch {
		// Best-effort removal; the replacement starts fresh either way.
	}
}

/** Removes an expired record and its folder. */
export async function forgetSaved(stateDir: string, key: string): Promise<void> {
	await fs.promises.rm(savedPath(stateDir, key), { force: true }).catch(() => {});
	await fs.promises.rm(path.join(stateDir, CWDS, key), { recursive: true, force: true }).catch(() => {});
}

/** Forgets what no turn went on with for a week. */
export async function pruneSaved(stateDir: string, now: number = Date.now()): Promise<void> {
	const dir = path.join(stateDir, SESSIONS);
	let names: string[];
	try {
		names = await fs.promises.readdir(dir);
	} catch {
		return;
	}
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const key = name.slice(0, -".json".length);
		const at =
			readSaved(stateDir, key)?.updatedAt ??
			(await fs.promises.stat(path.join(dir, name)).then(
				({ mtimeMs }) => mtimeMs,
				() => now,
			));
		if (now - at > KEEP_MS) await forgetSaved(stateDir, key);
	}
	// Folders whose record is already gone (a crash between the two, or an older prune).
	const cwds = path.join(stateDir, CWDS);
	let folders: string[];
	try {
		folders = await fs.promises.readdir(cwds);
	} catch {
		return;
	}
	for (const name of folders) {
		if (readSaved(stateDir, name) !== undefined) continue;
		const folder = path.join(cwds, name);
		const at = await fs.promises.stat(folder).then(
			({ mtimeMs }) => mtimeMs,
			() => now,
		);
		if (now - at > KEEP_MS) await fs.promises.rm(folder, { recursive: true, force: true }).catch(() => {});
	}
}
