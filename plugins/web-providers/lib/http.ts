// The execution policy ported from pi-web-providers: bounded request timeout, retries with exponential backoff, and
// abort support.

export class RequestTimeoutError extends Error {
	name = "RequestTimeoutError";
}

export function formatErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function formatDuration(ms: number): string {
	return ms >= 1000 ? `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s` : `${ms}ms`;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new Error("Aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error("Aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

function shouldRetry(error: unknown): boolean {
	if (error instanceof RequestTimeoutError) return true;
	const message = formatErrorMessage(error);
	if (/^Aborted$/i.test(message)) return false;
	if (/\b(400|401|403|404|422)\b/.test(message)) return false;
	return true;
}

/** Run `operation` with the timeout and retry policy; `attemptSignal` aborts with the call's signal or a timeout. */
export async function runWithExecutionPolicy<T>(
	label: string,
	operation: (signal: AbortSignal) => Promise<T>,
	settings: { requestTimeoutMs: number; retryCount: number; retryDelayMs: number },
	signal?: AbortSignal,
): Promise<T> {
	const maxAttempts = Math.max(1, settings.retryCount + 1);
	let lastError: unknown;
	for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
		if (signal?.aborted) throw new Error("Aborted");
		const controller = new AbortController();
		const onAbort = () => controller.abort();
		signal?.addEventListener("abort", onAbort, { once: true });
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const timeoutMs = settings.requestTimeoutMs;
			const timeoutMessage = timeoutMs === undefined ? undefined : `${label} timed out after ${formatDuration(timeoutMs)}.`;
			const work = operation(controller.signal);
			const result =
				timeoutMs === undefined
					? await work
					: await Promise.race([
							work,
							new Promise<never>((_resolve, reject) => {
								timer = setTimeout(() => {
									controller.abort();
									reject(new RequestTimeoutError(timeoutMessage));
								}, timeoutMs);
							}),
						]);
			return result;
		} catch (error) {
			lastError = error;
			if (!shouldRetry(error) || attempt >= maxAttempts) throw error;
			const delayMs = Math.min(settings.retryDelayMs * 2 ** (attempt - 1), 30_000);
			await sleep(delayMs, signal);
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
		}
	}
	throw lastError instanceof Error ? lastError : new Error(`${label} failed.`);
}
