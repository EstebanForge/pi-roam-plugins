// Antigravity quota: the agy CLI's own quota report (`agy -p /quota --output-format json`). The CLI is the only
// source: the Google Antigravity terms forbid direct service calls from third-party software. A signed-out agy tries
// to open a sign-in browser, so the opener commands are stubbed out with exit-1 scripts on a temporary PATH.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execText, type ExecFailure } from "../exec.ts";
import type { ProviderQuota, WindowQuota } from "../types.ts";
import { type QuotaDeps } from "./deps.ts";

/** SSH session variables stripped so agy uses its file-based token store. */
const SSH_VARS = ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"] as const;

function guardedEnv(env: Record<string, string | undefined>, dir: string): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = { ...env };
	for (const key of SSH_VARS) delete out[key];
	const pathValue = env.PATH ?? "";
	out.PATH = `${dir}${path.delimiter}${pathValue}`;
	return out;
}

function newOpenerGuard(): string | undefined {
	let dir: string;
	try {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-quotas-agy-"));
	} catch {
		return undefined;
	}
	const stub = "#!/bin/sh\nexit 1\n";
	for (const name of ["open", "xdg-open"]) {
		try {
			fs.writeFileSync(path.join(dir, name), stub, { mode: 0o700 });
		} catch {
			fs.rmSync(dir, { recursive: true, force: true });
			return undefined;
		}
	}
	return dir;
}

function firstLine(text: string): string {
	for (const line of text.trim().split("\n")) {
		const trimmed = line.trim();
		if (trimmed !== "") return trimmed;
	}
	return "no output";
}

function isSignOutText(text: string): boolean {
	const lower = text.toLowerCase();
	return ["authentication required", "authentication failed", "not signed in", "please log in"].some((phrase) =>
		lower.includes(phrase),
	);
}

function agyShortName(name: string): string {
	if (name === "Gemini Models") return "Gemini";
	if (name === "Claude and GPT models") return "Claude/GPT";
	return name;
}

export function agyLabel(group: string, window: string): string {
	const name = agyShortName(group);
	if (window.includes("Weekly")) return `${name} weekly`;
	if (window.includes("Five Hour")) return `${name} 5h`;
	return `${name} ${window}`;
}

export function agyPeriod(window: string): number {
	if (window.includes("Weekly")) return 7 * 24 * 3600;
	if (window.includes("Five Hour")) return 5 * 3600;
	return 0;
}

/** Parses agy's reset column: RFC3339, or "YYYY-MM-DD HH:mm -07:00" / "YYYY-MM-DD HH:mm -07"; the Unix epoch means none. */
export function agyResetTime(raw: string): string | undefined {
	const trimmed = raw.trim();
	let ms = Date.parse(trimmed);
	if (!Number.isFinite(ms)) {
		const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}) ([+-]\d{2}):?(\d{2})$/.exec(trimmed);
		if (m) ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}${m[6]}:${m[7]}`);
	}
	if (!Number.isFinite(ms)) return undefined;
	const date = new Date(ms);
	if (date.getUTCFullYear() <= 1970) return undefined;
	return date.toISOString();
}

export function parseAgyCliQuota(raw: string): WindowQuota[] | undefined {
	let env: { response?: string };
	try {
		env = JSON.parse(raw) as { response?: string };
	} catch {
		return undefined;
	}
	if (typeof env.response !== "string") return undefined;
	const windows: WindowQuota[] = [];
	for (const row of env.response.split("\n")) {
		const fields = row.trim().split("\t");
		if (fields.length < 4) continue;
		const remaining = Number.parseFloat(fields[2]!.trim().replace(/%$/, ""));
		if (!Number.isFinite(remaining)) continue;
		const window: WindowQuota = {
			label: agyLabel(fields[0]!, fields[1]!),
			percent: 100 - remaining,
			unit: "%",
		};
		const reset = agyResetTime(fields[3]!);
		if (reset !== undefined) window.resets_at = reset;
		const period = agyPeriod(fields[1]!);
		if (period > 0) window.period_seconds = period;
		windows.push(window);
	}
	return windows;
}

export async function fetchAntigravityQuota(deps: QuotaDeps): Promise<ProviderQuota> {
	const q: ProviderQuota = {
		id: "antigravity",
		name: "Antigravity",
		plan: "Pro",
		windows: [],
		updated_at: new Date().toISOString(),
	};
	const guard = newOpenerGuard();
	const env = guard === undefined ? deps.env : guardedEnv(deps.env, guard);
	try {
		const { stdout } = await execText("agy", ["-p", "/quota", "--output-format", "json"], {
			timeoutMs: 15_000,
			env: env as NodeJS.ProcessEnv,
		});
		const windows = parseAgyCliQuota(stdout);
		if (windows === undefined) {
			q.error = "agy returned no quota report";
			return q;
		}
		q.windows = windows;
	} catch (error) {
		const failure = error as Partial<ExecFailure>;
		if (failure.missing) {
			q.error = "agy is not installed";
		} else {
			const combined = `${failure.stdout ?? ""}\n${failure.stderr ?? ""}`;
			if (isSignOutText(combined)) q.error = "agy is not signed in; run agy to sign in";
			else if (failure.timedOut) q.error = "agy quota timed out";
			else q.error = `agy quota failed: ${firstLine(combined)}`;
		}
	} finally {
		if (guard !== undefined) fs.rmSync(guard, { recursive: true, force: true });
	}
	return q;
}
