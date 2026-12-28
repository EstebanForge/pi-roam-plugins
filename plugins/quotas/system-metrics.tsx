// The System card at the top of the Quotas page: CPU usage with a rolling 30-sample graph and a RAM meter, refreshed
// every 5 seconds while the page is mounted (no overlapping requests, a 4 s timeout, aborted on unmount).

import { useEffect, useState } from "react";
import { authHeaders } from "./lib/auth.ts";
import { cpuGraph, formatBytes, type SystemMetricsSample } from "./lib/system.ts";
import { SYSTEM_PATH } from "./own.ts";
import styles from "./quotas.module.css";

const HISTORY_LIMIT = 30;
const REFRESH_MS = 5000;
const TIMEOUT_MS = 4000;

function meterClass(percent: number): string {
	if (percent >= 90) return styles.valueCritical;
	if (percent >= 75) return styles.valueHigh;
	return styles.value;
}

function barClass(percent: number): string {
	if (percent >= 90) return styles.barCritical;
	if (percent >= 75) return styles.barHigh;
	return styles.barNormal;
}

export function SystemMetricsView({ history, error }: { history: SystemMetricsSample[]; error: string }) {
	const current = history.at(-1);
	if (current === undefined) {
		return (
			<section aria-label="System metrics" className={styles.systemCard} data-quotas-system="">
				<div className={styles.systemHead}>
					<h2 className={styles.systemTitle}>System</h2>
					<span className={styles.systemInterval}>Every 5 s</span>
				</div>
				{error !== "" ? (
					<p className={styles.systemUnavailable}>System metrics unavailable. Retrying every 5 seconds.</p>
				) : (
					<div className={styles.systemSkeleton} role="status" aria-label="Loading system metrics">
						<div className={styles.skeletonLine} />
						<div className={styles.skeletonGraph} />
						<div className={styles.skeletonLineShort} />
						<div className={styles.skeletonBar} />
					</div>
				)}
			</section>
		);
	}

	const cpu = current.cpu_percent;
	const memoryPercent =
		current.memory_total_bytes > 0
			? Math.min(100, (current.memory_used_bytes / current.memory_total_bytes) * 100)
			: 0;
	const graph = cpuGraph(history.map((sample) => sample.cpu_percent));
	const cpuColor = meterClass(cpu);

	return (
		<section aria-label="System metrics" className={styles.systemCard} data-quotas-system="">
			<div className={styles.systemHead}>
				<h2 className={styles.systemTitle}>System</h2>
				<span className={styles.systemInterval}>
					<span className={styles.systemDot} aria-hidden="true" />
					Every 5 s
				</span>
			</div>

			<div className={styles.systemRow}>
				<h3 className={styles.systemSubhead}>CPU</h3>
				<span className={styles.systemCpuValue} data-quotas-cpu={cpu}>
					{cpu.toFixed(1)}%
				</span>
			</div>
			<svg
				viewBox="0 0 300 64"
				className={`${styles.cpuGraph} ${cpuColor}`}
				role="img"
				aria-label={`CPU history, current ${cpu.toFixed(1)}%`}
				preserveAspectRatio="none"
			>
				<path d={graph.area} fill="currentColor" opacity="0.12" />
				<path
					d={graph.line}
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
					strokeLinejoin="round"
					strokeLinecap="round"
					vectorEffect="non-scaling-stroke"
				/>
				<circle cx={graph.last.x} cy={graph.last.y} r="2.5" fill="currentColor" />
			</svg>

			<div className={styles.memoryRow}>
				<div>
					<h3 className={styles.systemSubhead}>Memory</h3>
					<p className={styles.memorySub} data-quotas-memory="">
						{formatBytes(current.memory_used_bytes)} / {formatBytes(current.memory_total_bytes)}
					</p>
				</div>
				<span className={styles.memoryValue}>{memoryPercent.toFixed(1)}%</span>
			</div>
			<div
				className={styles.memoryTrack}
				role="progressbar"
				aria-label="Memory usage"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Number(memoryPercent.toFixed(1))}
			>
				<div
					className={`${styles.memoryFill} ${barClass(memoryPercent)}`}
					style={{ width: `${memoryPercent}%` }}
				/>
			</div>
			{error !== "" ? <p className={styles.systemError}>{error}</p> : null}
		</section>
	);
}

export function SystemMetrics() {
	const [history, setHistory] = useState<SystemMetricsSample[]>([]);
	const [error, setError] = useState("");

	useEffect(() => {
		let dead = false;
		let busy = false;
		const controller = new AbortController();
		const round = async () => {
			if (busy) return;
			busy = true;
			try {
				const res = await fetch(SYSTEM_PATH, {
					cache: "no-store",
					headers: { Accept: "application/json", ...authHeaders() },
					signal: AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT_MS)]),
				});
				if (!res.ok) throw new Error(`system metrics ${res.status}`);
				const sample = (await res.json()) as SystemMetricsSample;
				if (dead) return;
				setHistory((previous) => [...previous, sample].slice(-HISTORY_LIMIT));
				setError("");
			} catch {
				if (!dead && !controller.signal.aborted) setError("Refresh failed. Retrying in 5 seconds.");
			} finally {
				busy = false;
			}
		};
		void round();
		const timer = setInterval(() => void round(), REFRESH_MS);
		return () => {
			dead = true;
			clearInterval(timer);
			controller.abort();
		};
	}, []);

	return <SystemMetricsView history={history} error={error} />;
}
