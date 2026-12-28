// The server's system metrics sampler (Linux /proc, macOS top/vm_stat/sysctl): one sample cached for a second, a short
// prime when the CPU counters are stale (first call or more than 30 s since the last one) so the percentage is a real
// delta, and one in-flight sample shared by concurrent callers.

import fs from "node:fs/promises";
import { execText } from "./exec.ts";
import {
	type CpuJiffies,
	cpuUsagePercent,
	parseDarwinCPU,
	parseDarwinMemory,
	parseProcCPU,
	parseProcMemory,
	type SystemMetricsSample,
} from "./system.ts";

const STALE_CPU_DELTA_MS = 30_000;
const PRIME_MS = 150;
const CACHE_MS = 1000;

export interface SystemSamplerDeps {
	readonly readCpu: () => Promise<CpuJiffies>;
	readonly readMemory: () => Promise<{ used: number; total: number }>;
	readonly now: () => number;
	readonly sleep: (ms: number) => Promise<void>;
	readonly primeMs: number;
}

export type SystemMetricsSampler = () => Promise<SystemMetricsSample>;

/** The delta-based sampler: a fresh sample for a second, priming the CPU counters when stale, one sample at a time. */
export function createDeltaSampler(deps: SystemSamplerDeps): SystemMetricsSampler {
	let previous: CpuJiffies | undefined;
	let previousAt = 0;
	let cached: SystemMetricsSample | undefined;
	let validUntil = 0;
	let inflight: Promise<SystemMetricsSample> | undefined;

	const sample = async (): Promise<SystemMetricsSample> => {
		let current = await deps.readCpu();
		if (previous === undefined || deps.now() - previousAt > STALE_CPU_DELTA_MS) {
			previous = current;
			await deps.sleep(deps.primeMs);
			current = await deps.readCpu();
		}
		const percent = cpuUsagePercent(previous, current);
		previous = current;
		previousAt = deps.now();
		const memory = await deps.readMemory();
		const at = deps.now();
		cached = {
			cpu_percent: percent,
			memory_used_bytes: memory.used,
			memory_total_bytes: memory.total,
			sampled_at: new Date(at).toISOString(),
		};
		validUntil = at + CACHE_MS;
		return cached;
	};

	return () => {
		if (cached !== undefined && deps.now() < validUntil) return Promise.resolve(cached);
		if (inflight !== undefined) return inflight;
		inflight = sample().finally(() => {
			inflight = undefined;
		});
		return inflight;
	};
}

/** A sampler over arbitrary commands (macOS): one sample cached for a second, concurrent callers share it. */
export function createCachedSampler(
	read: () => Promise<Omit<SystemMetricsSample, "sampled_at">>,
	now: () => number = Date.now,
): SystemMetricsSampler {
	let cached: SystemMetricsSample | undefined;
	let validUntil = 0;
	let inflight: Promise<SystemMetricsSample> | undefined;
	return () => {
		if (cached !== undefined && now() < validUntil) return Promise.resolve(cached);
		if (inflight !== undefined) return inflight;
		inflight = read()
			.then((value) => {
				const at = now();
				cached = { ...value, sampled_at: new Date(at).toISOString() };
				validUntil = at + CACHE_MS;
				return cached;
			})
			.finally(() => {
				inflight = undefined;
			});
		return inflight;
	};
}

async function readLinuxCpu(): Promise<CpuJiffies> {
	return parseProcCPU(await fs.readFile("/proc/stat", "utf8"));
}

async function readLinuxMemory(): Promise<{ used: number; total: number }> {
	return parseProcMemory(await fs.readFile("/proc/meminfo", "utf8"));
}

async function darwinCommand(name: string, args: readonly string[]): Promise<string> {
	try {
		const { stdout, stderr } = await execText(name, args, { timeoutMs: 10_000 });
		return stdout + stderr;
	} catch (error) {
		const failure = error as { stdout?: string; stderr?: string; message?: string };
		throw new Error(`${name}: ${failure.message ?? "failed"}`);
	}
}

async function readDarwinSample(): Promise<Omit<SystemMetricsSample, "sampled_at">> {
	const cpuOutput = await darwinCommand("top", ["-l", "2", "-n", "0", "-s", "1", "-stats", "cpu"]);
	const percent = parseDarwinCPU(cpuOutput);
	const totalOutput = await darwinCommand("sysctl", ["-n", "hw.memsize"]);
	const total = Number(totalOutput.trim());
	if (!Number.isSafeInteger(total) || total <= 0) throw new Error("invalid total memory");
	const vmOutput = await darwinCommand("vm_stat", []);
	const used = parseDarwinMemory(vmOutput, total);
	return { cpu_percent: percent, memory_used_bytes: used, memory_total_bytes: total };
}

let defaultSampler: SystemMetricsSampler | undefined;

/** The platform's sampler: Linux /proc or macOS commands; other platforms report unavailable. */
export function systemMetricsSampler(): SystemMetricsSampler | undefined {
	if (defaultSampler !== undefined) return defaultSampler;
	if (process.platform === "linux") {
		defaultSampler = createDeltaSampler({
			readCpu: readLinuxCpu,
			readMemory: readLinuxMemory,
			now: Date.now,
			sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			primeMs: PRIME_MS,
		});
	} else if (process.platform === "darwin") {
		defaultSampler = createCachedSampler(readDarwinSample);
	} else {
		return undefined;
	}
	return defaultSampler;
}
