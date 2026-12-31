// A wait that ends with what waits.

/** Waits so long; `false` where the plugin ended first. */
export const pause = (ms: number, signal: AbortSignal): Promise<boolean> =>
	new Promise((resolve) => {
		if (signal.aborted) return resolve(false);
		const ended = () => {
			clearTimeout(timer);
			resolve(false);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", ended);
			resolve(true);
		}, ms);
		signal.addEventListener("abort", ended, { once: true });
	});
