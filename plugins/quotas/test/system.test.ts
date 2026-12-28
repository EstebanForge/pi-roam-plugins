import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	cpuGraph,
	cpuUsagePercent,
	formatBytes,
	parseDarwinCPU,
	parseDarwinMemory,
	parseProcCPU,
	parseProcMemory,
	roundPercent,
} from "../lib/system.ts";
import { createDeltaSampler } from "../lib/system-sampler.ts";

describe("system metrics parsers", () => {
	it("parses the aggregate CPU row of /proc/stat (user..steal, idle+iowait)", () => {
		const cpu = parseProcCPU(
			["cpu  100 10 50 800 20 5 5 10 0 0", "cpu0 50 5 25 400 10 2 2 5 0 0", "intr 1 2 3"].join("\n"),
		);
		assert.equal(cpu.total, 100 + 10 + 50 + 800 + 20 + 5 + 5 + 10);
		assert.equal(cpu.idle, 800 + 20);
		assert.throws(() => parseProcCPU("cpu 1 2 3"), /short aggregate CPU row/);
		assert.throws(() => parseProcCPU("intr 1"), /aggregate CPU row missing/);
	});

	it("computes CPU usage from two jiffy samples", () => {
		assert.equal(cpuUsagePercent({ total: 100, idle: 50 }, { total: 200, idle: 120 }), 30);
		assert.equal(cpuUsagePercent({ total: 200, idle: 120 }, { total: 200, idle: 120 }), 0);
		assert.equal(roundPercent(100.44), 100);
		assert.equal(roundPercent(33.36), 33.4);
	});

	it("parses /proc/meminfo MemTotal and MemAvailable in kB", () => {
		const mem = parseProcMemory(
			["MemTotal:       16384000 kB", "MemFree:         1000000 kB", "MemAvailable:    8192000 kB"].join("\n"),
		);
		assert.equal(mem.total, 16384000 * 1024);
		assert.equal(mem.used, (16384000 - 8192000) * 1024);
		assert.throws(() => parseProcMemory("MemTotal: 1 MB\nMemAvailable: 1 kB"), /unexpected unit/);
		assert.throws(() => parseProcMemory("MemTotal: 10 kB"), /invalid memory counters/);
	});

	it("parses macOS top CPU output and vm_stat memory", () => {
		const cpu = parseDarwinCPU(
			[
				"CPU usage: 5.0% user, 10.0% sys, 85.0% idle",
				"CPU usage: 12.5% user, 7.5% sys, 80.0% idle",
			].join("\n"),
		);
		assert.equal(cpu, 20);
		assert.throws(() => parseDarwinCPU("no sample"), /CPU sample missing/);
		const vm = [
			"Mach Virtual Memory Statistics: (page size of 16384 bytes)",
			"Pages free:                               10000.",
			"Pages active:                             20000.",
			"Pages inactive:                           30000.",
			"Pages wired down:                         10000.",
			"Pages purgeable:                           2000.",
			"Anonymous pages:                          50000.",
			"Pages occupied by compressor:              5000.",
		].join("\n");
		const total = 4 * 1024 ** 3;
		const used = parseDarwinMemory(vm, total);
		assert.equal(used, (50000 - 2000 + 10000 + 5000) * 16384);
		assert.throws(() => parseDarwinMemory(vm, 1024), /used memory above total/);
	});

	it("formats bytes and builds the CPU graph path", () => {
		assert.equal(formatBytes(0), "0 B");
		assert.equal(formatBytes(1024), "1.0 KB");
		assert.equal(formatBytes(6 * 1024 ** 3), "6.0 GB");
		assert.equal(formatBytes(100 * 1024 ** 3), "100 GB");
		const graph = cpuGraph([0, 50, 100]);
		assert.equal(graph.line, "M0.00,64.00 L150.00,32.00 L300.00,0.00");
		assert.equal(graph.area, "M0.00,64.00 L150.00,32.00 L300.00,0.00 L300.00,64 L0.00,64 Z");
		assert.deepEqual(graph.last, { x: 300, y: 0 });
	});
});

describe("system metrics sampler", () => {
	it("primes on the first call, caches for a second and primes again when stale", async () => {
		let now = 1_000_000;
		let reads = 0;
		let sleeps = 0;
		const sampler = createDeltaSampler({
			readCpu: async () => {
				reads++;
				return reads === 1 ? { total: 100, idle: 50 } : { total: 200, idle: 120 };
			},
			readMemory: async () => ({ used: 4 * 1024 ** 3, total: 16 * 1024 ** 3 }),
			now: () => now,
			sleep: async () => {
				sleeps++;
			},
			primeMs: 150,
		});
		const first = await sampler();
		assert.equal(sleeps, 1);
		assert.equal(reads, 2);
		assert.equal(first.cpu_percent, 30);
		assert.equal(first.memory_used_bytes, 4 * 1024 ** 3);
		assert.equal(first.sampled_at, new Date(1_000_000).toISOString());
		// Cached within the second.
		now += 500;
		const cached = await sampler();
		assert.equal(cached, first);
		assert.equal(reads, 2);
		// After the cache and the 30 s stale delta, the sampler primes again.
		now += 40_000;
		reads = 0;
		const primed = await sampler();
		assert.equal(sleeps, 2);
		assert.equal(reads, 2);
		assert.equal(primed.cpu_percent, 30);
	});

	it("shares one in-flight sample across concurrent callers", async () => {
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let reads = 0;
		const sampler = createDeltaSampler({
			readCpu: async () => {
				reads++;
				if (reads === 2) await gate;
				return reads === 1 ? { total: 100, idle: 50 } : { total: 200, idle: 100 };
			},
			readMemory: async () => ({ used: 1, total: 2 }),
			now: () => 1_000_000,
			sleep: async () => {},
			primeMs: 1,
		});
		const a = sampler();
		const b = sampler();
		release?.();
		const [first, second] = await Promise.all([a, b]);
		assert.equal(first, second);
		assert.equal(reads, 2);
	});
});
