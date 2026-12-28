// Fireworks Nexus quota: the nexus CLI's minted identity (~/.nexus/minted-key.json) and exported API key, then the
// Nexus plans and usage endpoints.

import fs from "node:fs";
import path from "node:path";
import { execText, type ExecFailure } from "../exec.ts";
import type { HttpGet } from "../http.ts";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { messageOf, type QuotaDeps } from "./deps.ts";

export const FIREWORKS_API_BASE = "https://api.fireworks.ai/v1";
const SESSION_PERIOD = 5 * 3600;
const MONTHLY_PERIOD = 30 * 24 * 3600;
const MAX_IDENTITY_BYTES = 64 * 1024;
const MIN_KEY_LEN = 16;
const MAX_KEY_LEN = 512;
const KEY_EXPORT_TIMEOUT_MS = 15_000;

export interface FireworksCredentials {
	readonly key: string;
	readonly accountId: string;
	readonly userId: string;
}

export interface FireworksUsage {
	monthly?: FireworksWindow | null;
	rollingWindow?: FireworksWindow | null;
}

export interface FireworksWindow {
	usedPercent?: number | null;
	startTime?: string;
	endTime?: string;
}

export function findNexusCommand(pathEnv: string, home: string): string | undefined {
	const isExecutable = (candidate: string): boolean => {
		try {
			const info = fs.statSync(candidate);
			return !info.isDirectory() && (info.mode & 0o111) !== 0;
		} catch {
			return false;
		}
	};
	for (const dir of pathEnv.split(path.delimiter)) {
		if (dir === "") continue;
		const candidate = path.join(dir, "nexus");
		if (isExecutable(candidate)) return candidate;
	}
	if (home !== "") {
		const candidates = [path.join(home, ".local", "bin", "nexus")];
		if (process.platform === "darwin") candidates.push("/opt/homebrew/bin/nexus");
		candidates.push("/usr/local/bin/nexus", "/usr/bin/nexus");
		for (const candidate of candidates) if (isExecutable(candidate)) return candidate;
	}
	return undefined;
}

export function parseNexusUserName(raw: string): { accountId: string; userId: string } | undefined {
	const parts = raw.trim().split("/");
	if (parts.length !== 4 || parts[0] !== "accounts" || parts[2] !== "users") return undefined;
	if (!validNexusSegment(parts[1]!) || !validNexusSegment(parts[3]!)) return undefined;
	return { accountId: parts[1]!, userId: parts[3]! };
}

function validNexusSegment(segment: string): boolean {
	if (segment === "" || segment === "." || segment === "..") return false;
	for (const ch of segment) {
		const allowed =
			(ch >= "a" && ch <= "z") ||
			(ch >= "A" && ch <= "Z") ||
			(ch >= "0" && ch <= "9") ||
			ch === "-" ||
			ch === "_" ||
			ch === "." ||
			ch === "@";
		if (!allowed) return false;
	}
	return true;
}

export function readNexusIdentity(
	home: string,
	now = Date.now(),
): { accountId: string; userId: string; expiresAt: string } {
	const unreadable = "nexus sign-in data unreadable; run nexus login";
	const file = path.join(home, ".nexus", "minted-key.json");
	let info: fs.Stats;
	try {
		info = fs.statSync(file);
	} catch {
		throw new Error(unreadable);
	}
	if (!info.isFile() || info.size > MAX_IDENTITY_BYTES) throw new Error(unreadable);
	let raw: string;
	try {
		raw = fs.readFileSync(file, "utf8");
	} catch {
		throw new Error(unreadable);
	}
	if (Buffer.byteLength(raw) > MAX_IDENTITY_BYTES) throw new Error(unreadable);
	let minted: { userName?: unknown; expiresAt?: unknown };
	try {
		minted = JSON.parse(raw) as { userName?: unknown; expiresAt?: unknown };
	} catch {
		throw new Error(unreadable);
	}
	if (typeof minted.userName !== "string") throw new Error(unreadable);
	const ids = parseNexusUserName(minted.userName);
	if (ids === undefined) throw new Error(unreadable);
	let expiresAt = "";
	if (typeof minted.expiresAt === "string" && minted.expiresAt.trim() !== "") {
		const trimmed = minted.expiresAt.trim();
		const ms = Date.parse(trimmed);
		if (Number.isFinite(ms)) {
			expiresAt = new Date(ms).toISOString();
			if (now > ms) throw new Error("nexus sign-in expired; run nexus login");
		}
	}
	return { ...ids, expiresAt };
}

export function validFireworksKey(raw: string): string | undefined {
	const key = raw.trim();
	if (key.length < MIN_KEY_LEN || key.length > MAX_KEY_LEN) return undefined;
	for (let i = 0; i < key.length; i++) {
		const code = key.charCodeAt(i);
		if (code < 0x21 || code > 0x7e) return undefined;
	}
	return key;
}

export async function exportNexusKey(bin: string, env: Record<string, string | undefined>): Promise<string> {
	try {
		const { stdout } = await execText(bin, ["key", "export", "--stored-only"], {
			timeoutMs: KEY_EXPORT_TIMEOUT_MS,
			env: env as NodeJS.ProcessEnv,
		});
		const key = validFireworksKey(stdout);
		if (key === undefined) throw new Error("nexus key export returned an invalid key; update nexus and run nexus login");
		return key;
	} catch (error) {
		if (error instanceof Error && error.message.startsWith("nexus key export returned")) throw error;
		const failure = error as Partial<ExecFailure>;
		if (failure.timedOut) throw new Error("nexus key export timed out");
		if (failure.stderr !== undefined) {
			const stderr = failure.stderr.toLowerCase();
			if (stderr.includes("keychain") || stderr.includes("keyring") || stderr.includes("secret service")) {
				throw new Error("nexus could not access its credential store; allow access and retry");
			}
			throw new Error("nexus key export failed; run nexus login");
		}
		throw new Error("nexus key export failed");
	}
}

export async function readFireworksCredentials(
	deps: QuotaDeps,
): Promise<{ ok: true; creds: FireworksCredentials } | { ok: false; error: string }> {
	const bin = findNexusCommand(deps.env.PATH ?? "", deps.home);
	if (bin === undefined) return { ok: false, error: "nexus CLI not found; install it and run nexus login" };
	let identity: { accountId: string; userId: string };
	try {
		identity = readNexusIdentity(deps.home);
	} catch (error) {
		return { ok: false, error: messageOf(error) };
	}
	try {
		const key = await exportNexusKey(bin, deps.env);
		return { ok: true, creds: { key, ...identity } };
	} catch (error) {
		return { ok: false, error: messageOf(error) };
	}
}

async function fireworksGet(
	get: HttpGet,
	baseURL: string,
	creds: FireworksCredentials,
	pathname: string,
): Promise<string> {
	const res = await get(`${baseURL.replace(/\/+$/, "")}${pathname}`, {
		Authorization: `Bearer ${creds.key}`,
		Accept: "application/json",
	});
	if (res.status === 401 || res.status === 403) throw new Error("Fireworks Nexus rejected the key; run nexus login");
	if (res.status === 429) throw new Error("Fireworks Nexus rate limited; try again shortly");
	if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
	return res.body;
}

export function fireworksCurrentPlan(body: string): { plan: string; enterprise: boolean } {
	let parsed: { nexusPlans?: unknown };
	try {
		parsed = JSON.parse(body) as { nexusPlans?: unknown };
	} catch {
		throw new Error("Fireworks Nexus returned an invalid response");
	}
	if (!Array.isArray(parsed.nexusPlans)) throw new Error("Fireworks Nexus returned an invalid response");
	const plans = parsed.nexusPlans as Array<{ tier?: unknown; state?: unknown }>;
	let chosen: { tier?: unknown; state?: unknown } | undefined;
	for (const plan of plans) {
		if (plan.state === "ACTIVE" || plan.state === "CANCELING") {
			chosen = plan;
			break;
		}
	}
	if (chosen === undefined) {
		for (const plan of plans) {
			if (plan.state !== "ENDED") {
				chosen = plan;
				break;
			}
		}
	}
	if (chosen === undefined) throw new Error("no active Fireworks Nexus plan");
	const tier = typeof chosen.tier === "string" ? chosen.tier.trim() : "";
	switch (tier) {
		case "PRO":
			return { plan: "Nexus Pro", enterprise: false };
		case "TEAMS":
			return { plan: "Nexus Team", enterprise: false };
		case "ENTERPRISE":
			return { plan: "Nexus Enterprise", enterprise: true };
		case "":
			return { plan: "Fireworks Nexus", enterprise: false };
		default:
			return { plan: tier, enterprise: false };
	}
}

function fireworksTime(raw: string | undefined): number | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (trimmed === "") return undefined;
	const ms = Date.parse(trimmed);
	return Number.isFinite(ms) ? ms : undefined;
}

function fireworksWindowQuota(
	window: FireworksWindow | null | undefined,
	label: string,
	fallbackPeriod: number,
): WindowQuota | undefined {
	if (window === null || window === undefined) return undefined;
	const percent = window.usedPercent;
	if (typeof percent !== "number" || !Number.isFinite(percent)) {
		throw new Error("Fireworks Nexus returned an invalid usage response");
	}
	const clamped = Math.min(100, Math.max(0, percent));
	const start = fireworksTime(window.startTime);
	const end = fireworksTime(window.endTime);
	let period = fallbackPeriod;
	if (start !== undefined && end !== undefined && end > start) {
		period = Math.max(1, Math.round((end - start) / 1000));
	}
	const out: WindowQuota = { label, percent: clamped, unit: "%", period_seconds: period };
	if (end !== undefined) out.resets_at = new Date(end).toISOString();
	return out;
}

export function fireworksMapUsage(body: string): WindowQuota[] {
	let parsed: FireworksUsage;
	try {
		parsed = JSON.parse(body) as FireworksUsage;
	} catch {
		throw new Error("Fireworks Nexus returned an invalid usage response");
	}
	if ((parsed.rollingWindow ?? null) === null && (parsed.monthly ?? null) === null) {
		throw new Error("Fireworks Nexus returned no usage windows");
	}
	const windows: WindowQuota[] = [];
	const session = fireworksWindowQuota(parsed.rollingWindow, "Session (5h)", SESSION_PERIOD);
	if (session !== undefined) windows.push(session);
	const monthly = fireworksWindowQuota(parsed.monthly, "Monthly", MONTHLY_PERIOD);
	if (monthly !== undefined) windows.push(monthly);
	return windows;
}

export async function fetchFireworksQuotaWithCreds(
	get: HttpGet,
	baseURL: string,
	creds: FireworksCredentials,
): Promise<ProviderQuota> {
	const q: ProviderQuota = {
		id: "fireworks",
		name: "Fireworks Nexus",
		plan: "",
		windows: [],
		updated_at: new Date().toISOString(),
	};
	try {
		const plansBody = await fireworksGet(
			get,
			baseURL,
			creds,
			`/accounts/${encodeURIComponent(creds.accountId)}/nexusPlans?pageSize=10`,
		);
		const { plan, enterprise } = fireworksCurrentPlan(plansBody);
		q.plan = plan;
		if (enterprise) return q;
		const usagePath = `/accounts/${encodeURIComponent(creds.accountId)}/users/${encodeURIComponent(creds.userId)}/nexusPlanUsage`;
		const usageBody = await fireworksGet(get, baseURL, creds, usagePath);
		q.windows = fireworksMapUsage(usageBody);
	} catch (error) {
		q.error = messageOf(error);
	}
	return q;
}

export async function fetchFireworksQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const read = await readFireworksCredentials(deps);
	if (!read.ok) {
		return {
			id: "fireworks",
			name: "Fireworks Nexus",
			plan: "",
			windows: [],
			updated_at: new Date().toISOString(),
			error: read.error,
		};
	}
	return fetchFireworksQuotaWithCreds(deps.get, FIREWORKS_API_BASE, read.creds);
}
