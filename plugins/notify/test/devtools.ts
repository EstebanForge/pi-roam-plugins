// The browser's own DevTools, beside the page's that Pi's kit gives: a service worker is a target of its own.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

type Message = {
	readonly id?: number;
	readonly result?: unknown;
	readonly error?: { readonly message: string };
	readonly method?: string;
	readonly params?: Readonly<Record<string, unknown>>;
	readonly sessionId?: string;
};
type Target = {
	readonly targetId: string;
	readonly type: string;
	readonly url: string;
	readonly browserContextId?: string;
};

/** The Chromium this process began. */
async function address(): Promise<string> {
	const { stdout } = await promisify(execFile)("ps", ["-axo", "ppid=,command="], { maxBuffer: 1 << 24 });
	for (const line of stdout.split("\n")) {
		const [, parent, folder] = /^\s*(\d+) .*--user-data-dir=(\S+)/.exec(line) ?? [];
		if (Number(parent) !== process.pid || folder === undefined) continue;
		const [port, path] = (await readFile(join(folder, "DevToolsActivePort"), "utf8")).split("\n");
		return `ws://127.0.0.1:${port}${path}`;
	}
	throw new Error("no Chromium of this process");
}

export async function devtools() {
	const socket = new WebSocket(await address());
	await new Promise((resolve, reject) => {
		socket.addEventListener("open", resolve);
		socket.addEventListener("error", reject);
	});
	let last = 0;
	const waiting = new Map<number, (message: Message) => void>();
	const listeners = new Set<(message: Message) => void>();
	socket.addEventListener("message", ({ data }) => {
		const message = JSON.parse(String(data)) as Message;
		if (message.id === undefined) for (const listener of listeners) listener(message);
		else {
			waiting.get(message.id)?.(message);
			waiting.delete(message.id);
		}
	});
	const call = <T>(method: string, params: object = {}, sessionId?: string): Promise<T> =>
		new Promise((resolve, reject) => {
			const id = ++last;
			waiting.set(id, ({ result, error }) =>
				error === undefined ? resolve(result as T) : reject(new Error(`${method}: ${error.message}`)),
			);
			socket.send(JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) }));
		});
	return {
		call,
		on: (listener: (message: Message) => void) => void listeners.add(listener),
		/** A session with the first target that is `wanted`, waited for. */
		attach: async (wanted: (target: Target) => boolean): Promise<string> => {
			for (let tries = 0; ; tries++) {
				const { targetInfos } = await call<{ targetInfos: Target[] }>("Target.getTargets", { filter: [{}] });
				const found = targetInfos.find(wanted);
				if (found !== undefined) {
					const { sessionId } = await call<{ sessionId: string }>("Target.attachToTarget", {
						targetId: found.targetId,
						flatten: true,
					});
					return sessionId;
				}
				if (tries > 100) throw new Error("no such target");
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		},
		close: () => socket.close(),
	};
}
