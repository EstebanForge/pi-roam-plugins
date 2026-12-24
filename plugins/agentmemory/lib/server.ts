// Detect, start and wait for the local agentmemory server, ported from pi-agentmemory's server.ts. The server is
// spawned detached so it outlives Pi Roam; a health check (with the unauthenticated livez fallback) answers "already
// running". Auto-start only acts when the address is loopback: a spawned local server can never answer a remote URL.

import { spawn } from "node:child_process";
import { guardPlaintextBearerAuth } from "./security.ts";

const NPX_ARGS = ["-y", "@agentmemory/agentmemory@latest"];
const START_TIMEOUT_MS = 20_000;
const POLL_INTERVAL_MS = 500;
const PROBE_TIMEOUT_MS = 5_000;
const IS_WIN = process.platform === "win32";
const SPAWN_COOLDOWN_MS = 30_000;

export const RETRY_HINT = "Retry once; if it fails again, tell the human.";

let lastSpawnAt = 0;

export type EnsureOptions = {
	baseUrl: string;
	secret?: string;
	autostart: boolean;
	npxFallback: boolean;
	timeoutMs?: number;
};

export type EnsureResult = { ok: true; started: boolean } | { ok: false; reason: string };

type StartAttempt = { up: boolean; installed: boolean; spawned: boolean };

let starting: Promise<StartAttempt> | null = null;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function healthUrl(baseUrl: string): string {
	return `${baseUrl.replace(/\/+$/, "")}/agentmemory/health`;
}

function livezUrl(baseUrl: string): string {
	return `${baseUrl.replace(/\/+$/, "")}/agentmemory/livez`;
}

export function isLoopbackHost(baseUrl: string): boolean {
	try {
		const { hostname } = new URL(baseUrl);
		const host = hostname.replace(/^\[|\]$/g, "");
		return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "::" || host.startsWith("127.");
	} catch {
		return false;
	}
}

export async function isServerHealthy(baseUrl: string, secret?: string, opts?: { fallbackToLivez?: boolean }): Promise<boolean> {
	guardPlaintextBearerAuth(baseUrl, secret);
	const headers: Record<string, string> = {};
	if (secret) headers.Authorization = `Bearer ${secret}`;
	try {
		const res = await fetch(healthUrl(baseUrl), { method: "GET", headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
		if (res.ok) {
			const body = (await res.json()) as { status?: string; health?: { status?: string } };
			const status = body.status ?? body.health?.status;
			return status !== "unhealthy" && status !== "down" && status !== undefined;
		}
	} catch {
		// fall through to livez when allowed
	}
	if (!opts?.fallbackToLivez) return false;
	try {
		const res = await fetch(livezUrl(baseUrl), { method: "GET", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
		return res.ok;
	} catch {
		return false;
	}
}

function runShort(cmd: string, args: string[], timeoutMs = 5000): Promise<number> {
	return new Promise((resolve) => {
		const child = spawn(cmd, args, { shell: true, stdio: "ignore", env: { ...process.env, CI: "1" } });
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			resolve(124);
		}, timeoutMs);
		child.on("error", () => {
			clearTimeout(timer);
			resolve(127);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve(code ?? 1);
		});
	});
}

export async function isCliInstalled(): Promise<boolean> {
	return (await runShort("agentmemory", ["--version"])) === 0;
}

function spawnServer(useNpx: boolean): void {
	const cmd = useNpx ? "npx" : "agentmemory";
	const args = useNpx ? NPX_ARGS : [];
	const child = spawn(cmd, args, { detached: true, stdio: "ignore", shell: IS_WIN, env: { ...process.env, CI: "1" } });
	child.on("error", () => {});
	child.unref();
}

async function waitForHealth(opts: EnsureOptions): Promise<boolean> {
	const deadline = Date.now() + (opts.timeoutMs ?? START_TIMEOUT_MS);
	while (Date.now() < deadline) {
		await sleep(POLL_INTERVAL_MS);
		if (await isServerHealthy(opts.baseUrl, opts.secret)) return true;
	}
	return false;
}

export async function ensureServer(opts: EnsureOptions): Promise<EnsureResult> {
	if (await isServerHealthy(opts.baseUrl, opts.secret, { fallbackToLivez: true })) return { ok: true, started: false };
	if (!isLoopbackHost(opts.baseUrl)) {
		return {
			ok: false,
			reason: `agentmemory server at ${opts.baseUrl} is unreachable. That address is another machine, so the server cannot be started or installed from here — do not install or start agentmemory on this machine. Check the network route to that host (VPN, tailscale, firewall) or tell the human, and continue without memory tools. ${RETRY_HINT}`,
		};
	}
	if (!opts.autostart) {
		return { ok: false, reason: "agentmemory server is not running and autostart is disabled (setting autostart=false). Start it manually with `agentmemory`. " + RETRY_HINT };
	}
	if (starting === null) {
		starting = (async (): Promise<StartAttempt> => {
			const installed = await isCliInstalled();
			if (!installed && !opts.npxFallback) return { up: false, installed, spawned: false };
			if (await isServerHealthy(opts.baseUrl, opts.secret, { fallbackToLivez: true })) return { up: true, installed, spawned: false };
			const recentlySpawned = Date.now() - lastSpawnAt < SPAWN_COOLDOWN_MS;
			if (!recentlySpawned) {
				lastSpawnAt = Date.now();
				spawnServer(!installed);
			}
			return { up: await waitForHealth(opts), installed, spawned: !recentlySpawned };
		})().finally(() => {
			starting = null;
		});
	}
	const attempt = await starting;
	if (attempt.up) return { ok: true, started: attempt.spawned };
	if (!attempt.installed && !opts.npxFallback) {
		return {
			ok: false,
			reason: "agentmemory server not running and the CLI is not installed. Install: `npm i -g @agentmemory/agentmemory`, or enable the npxFallback setting. See https://www.agent-memory.dev " + RETRY_HINT,
		};
	}
	return {
		ok: false,
		reason: `agentmemory server did not become healthy within ${Math.round((opts.timeoutMs ?? START_TIMEOUT_MS) / 1000)}s. First run downloads its engine; retry shortly or run \`agentmemory --verbose\`. ${RETRY_HINT}`,
	};
}
