// Relative time for the page: elapsed-past ("5m") for the last sync, and a countdown ("in 45m") for quota resets.

export function relTime(iso: string, now = Date.now()): string {
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return "";
	const s = Math.max(0, (now - t) / 1000);
	if (s < 60) return "now";
	if (s < 3600) return `${Math.floor(s / 60)}m`;
	if (s < 86400) return `${Math.floor(s / 3600)}h`;
	return `${Math.floor(s / 86400)}d`;
}

/** Countdown to a future deadline. Returns "in 45m" style fragments so the page renders "Resets in 45m". */
export function untilTime(iso: string, now = Date.now()): string {
	const t = Date.parse(iso);
	if (Number.isNaN(t)) return "";
	const remaining = t - now;
	if (remaining <= 0) return "now";
	const minutes = Math.max(1, Math.ceil(remaining / 60_000));
	const days = Math.floor(minutes / 1_440);
	const hours = Math.floor((minutes % 1_440) / 60);
	const rest = minutes % 60;
	if (days > 0) return hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`;
	if (hours > 0) return rest > 0 ? `in ${hours}h ${rest}m` : `in ${hours}h`;
	return `in ${rest}m`;
}

/** Whether an ISO timestamp is a real reset moment (omitted, or the year 1 zero time, is not). */
export function hasReset(resetsAt: string | undefined): resetsAt is string {
	if (resetsAt === undefined || resetsAt === "") return false;
	const t = Date.parse(resetsAt);
	return Number.isFinite(t) && new Date(t).getFullYear() > 2000;
}
