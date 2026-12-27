// The page's voice log: a small ring of events kept in memory and sent to the plugin's log route in batches, so a
// phone's failures reach the server's log where they can be read. Sent with keepalive, so a batch sent as the page goes
// still arrives. Never throws: diagnostics must not break dictation.

import { LOG_PATH } from "../own.ts";
import { authHeaders } from "./auth.ts";

export type LogEvent = { readonly t: number; readonly message: string };

const CAP = 40;
let pending: LogEvent[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
const client = Math.random().toString(36).slice(2, 10);

/** Records one event and schedules a flush. */
export function voiceLog(message: string): void {
	pending.push({ t: Date.now(), message: message.slice(0, 400) });
	if (pending.length > CAP) pending = pending.slice(pending.length - CAP);
	if (timer === undefined) timer = setTimeout(() => void flush(), 400);
}

/** Sends what is pending; a failure is dropped (the log is best effort). */
export async function flush(): Promise<void> {
	if (timer !== undefined) {
		clearTimeout(timer);
		timer = undefined;
	}
	if (pending.length === 0) return;
	const events = pending;
	pending = [];
	try {
		await fetch(LOG_PATH, {
			method: "POST",
			headers: { "Content-Type": "application/json", ...authHeaders() },
			body: JSON.stringify({ client, events }),
			keepalive: true,
		});
	} catch {
		// best effort
	}
}
