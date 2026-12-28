// System metrics shared by the server sampler and the page: one CPU/RAM sample, the Linux /proc and macOS parsers
// (ported from pi-couch internal/server/system_metrics*.go), and the page's byte formatter and CPU graph.

export interface SystemMetricsSample {
	cpu_percent: number;
	memory_used_bytes: number;
	memory_total_bytes: number;
	sampled_at: string;
}

export interface CpuJiffies {
	total: number;
	idle: number;
}

export function roundPercent(value: number): number {
	const clamped = Math.max(0, Math.min(100, value));
	return Math.round(clamped * 10) / 10;
}

export function cpuUsagePercent(previous: CpuJiffies, current: CpuJiffies): number {
	if (current.total <= previous.total || current.idle < previous.idle) return 0;
	const total = current.total - previous.total;
	const idle = current.idle - previous.idle;
	if (idle >= total) return 0;
	return roundPercent(((total - idle) * 100) / total);
}

/** Parses the aggregate `cpu` row of /proc/stat: user..steal (guest time is already in user and nice). */
export function parseProcCPU(contents: string): CpuJiffies {
	for (const line of contents.split("\n")) {
		const fields = line.trim().split(/\s+/);
		if (fields.length === 0 || fields[0] !== "cpu") continue;
		if (fields.length < 5) throw new Error("short aggregate CPU row");
		const sample: CpuJiffies = { total: 0, idle: 0 };
		// Fields 1..8 (user, nice, system, idle, iowait, irq, softirq, steal); idle is fields 4 and 5 (1-based).
		for (let i = 1; i < fields.length && i <= 8; i++) {
			const value = Number(fields[i]);
			if (!Number.isSafeInteger(value) || value < 0) throw new Error("CPU counter");
			sample.total += value;
			if (i === 4 || i === 5) sample.idle += value;
		}
		return sample;
	}
	throw new Error("aggregate CPU row missing");
}

/** Parses /proc/meminfo's MemTotal and MemAvailable (kB) into used and total bytes. */
export function parseProcMemory(contents: string): { used: number; total: number } {
	const values = new Map<string, number>();
	for (const line of contents.split("\n")) {
		const fields = line.trim().split(/\s+/);
		if (fields.length < 2) continue;
		const key = fields[0]!.replace(/:$/, "");
		if (key !== "MemTotal" && key !== "MemAvailable") continue;
		if (fields.length !== 3 || fields[2] !== "kB") throw new Error(`${key} has an unexpected unit`);
		const value = Number(fields[1]);
		if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${key} counter`);
		values.set(key, value * 1024);
	}
	const total = values.get("MemTotal");
	const available = values.get("MemAvailable");
	if (total === undefined || available === undefined || total === 0 || available > total) {
		throw new Error("invalid memory counters");
	}
	return { used: total - available, total };
}

/** Parses macOS `top -l 2 -stats cpu` output: the last "CPU usage:" line's idle percentage. */
export function parseDarwinCPU(output: string): number {
	let percent: number | undefined;
	for (const line of output.split("\n")) {
		if (!line.includes("CPU usage:")) continue;
		const parts = line.split(",");
		const idle = parts[parts.length - 1]!.trim().split(/\s+/);
		if (idle.length !== 2 || idle[1] !== "idle") throw new Error("unexpected CPU sample");
		const value = Number(idle[0]!.replace(/%$/, ""));
		if (!Number.isFinite(value)) throw new Error("CPU sample");
		percent = roundPercent(100 - value);
	}
	if (percent === undefined) throw new Error("CPU sample missing");
	return percent;
}

/** Parses macOS `vm_stat` into used memory: app memory plus wired and compressed pages, like Activity Monitor. */
export function parseDarwinMemory(output: string, total: number): number {
	const lines = output.trim().split("\n");
	if (lines.length < 2 || total === 0) throw new Error("invalid memory counters");
	let pageSize = 0;
	const header = lines[0]!.trim().split(/\s+/);
	for (let i = 0; i < header.length - 1; i++) {
		if (header[i] === "of") {
			pageSize = Number(header[i + 1]);
			break;
		}
	}
	if (!pageSize || !Number.isFinite(pageSize)) throw new Error("page size missing");

	const values = new Map<string, number>();
	const required = ["Anonymous pages", "Pages purgeable", "Pages wired down", "Pages occupied by compressor"];
	for (const line of lines.slice(1)) {
		const colon = line.indexOf(":");
		if (colon < 0) continue;
		const key = line.slice(0, colon);
		const raw = line.slice(colon + 1).trim().replace(/\.$/, "");
		const value = Number(raw);
		if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${key} counter`);
		values.set(key, value);
	}
	for (const key of required) {
		if (!values.has(key)) throw new Error(`${key} missing`);
	}
	if (values.get("Pages purgeable")! > values.get("Anonymous pages")!) throw new Error("invalid purgeable pages");
	const pages =
		values.get("Anonymous pages")! -
		values.get("Pages purgeable")! +
		values.get("Pages wired down")! +
		values.get("Pages occupied by compressor")!;
	const used = pages * pageSize;
	if (used > total) throw new Error("used memory above total");
	return used;
}

export function formatBytes(bytes: number): string {
	const units = ["B", "KB", "MB", "GB", "TB"];
	let value = bytes;
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function cpuGraph(history: number[], width = 300, height = 64) {
	if (history.length === 0) return { line: "", area: "", last: { x: 0, y: height } };
	const points = history.map((value, index) => ({
		x: history.length === 1 ? width / 2 : (index * width) / (history.length - 1),
		y: height - (Math.min(100, Math.max(0, value)) / 100) * height,
	}));
	const line = points
		.map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)},${point.y.toFixed(2)}`)
		.join(" ");
	const first = points[0]!;
	const last = points[points.length - 1]!;
	const area = `${line} L${last.x.toFixed(2)},${height} L${first.x.toFixed(2)},${height} Z`;
	return { line, area, last };
}
