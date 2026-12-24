// Nested AGENTS.md injection, ported from pi-nested-agents-md (the pi coding agent extension) to Pi Roam's tool hooks.
// When the read tool reads a file below the working folder, the AGENTS.md files of the folders between the file's
// folder and the working folder are appended to the read result, outermost first, each once per conversation. The
// working folder's own file is left out: Pi Roam already reads it (and the folders above it) into the prompt.

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

/** The file names looked for, in order: the first that exists in a folder is taken (the pi extension's default). */
export const NESTED_FILE_NAMES = ["AGENTS.md"] as const;

/** Most bytes injected from one AGENTS.md file. */
export const MAX_BYTES_PER_FILE = 32 * 1024;

/** Most bytes injected into one read result, across its files. */
export const MAX_BYTES_PER_READ = 128 * 1024;

/** How one injection is configured. */
export type NestedConfig = {
	readonly fileNames: readonly string[];
	readonly maxBytesPerFile: number;
	readonly maxBytesPerRead: number;
};

const DEFAULTS: NestedConfig = {
	fileNames: NESTED_FILE_NAMES,
	maxBytesPerFile: MAX_BYTES_PER_FILE,
	maxBytesPerRead: MAX_BYTES_PER_READ,
};

/** One AGENTS.md file injected into a read result. */
export type InjectedFileInfo = {
	readonly absolutePath: string;
	readonly directory: string;
	readonly truncated: boolean;
	readonly originalBytes: number;
	readonly injectedBytes: number;
};

/** What one read got: the text to append, the files it came from, and the files that failed to read. */
export type NestedInjection = {
	readonly injectedText: string;
	readonly injectedFiles: readonly InjectedFileInfo[];
	readonly errors: readonly { readonly path: string; readonly error: unknown }[];
};

const EMPTY: NestedInjection = { injectedText: "", injectedFiles: [], errors: [] };

/** Which folders' AGENTS.md each conversation already got; cleared on compaction. */
export class NestedCache {
	readonly #injected = new Map<string, Set<string>>();

	has(conversation: string, directory: string): boolean {
		return this.#injected.get(conversation)?.has(directory) ?? false;
	}

	mark(conversation: string, directory: string): void {
		let set = this.#injected.get(conversation);
		if (set === undefined) {
			set = new Set();
			this.#injected.set(conversation, set);
		}
		set.add(directory);
	}

	clear(conversation: string): void {
		this.#injected.delete(conversation);
	}
}

/** What one read gets: the text to append to its result (empty when nothing applies). */
export async function injectNestedAgents(input: {
	readonly env: ExecutionEnv;
	readonly filePath: string;
	readonly rootDir: string;
	readonly cache: NestedCache;
	readonly sessionKey: string;
	readonly context: Context;
	readonly config?: Partial<NestedConfig>;
}): Promise<NestedInjection> {
	const config = { ...DEFAULTS, ...input.config };
	const { env, context } = input;
	const absolute = await env.absolutePath(input.filePath, context);
	if (!absolute.ok) return EMPTY;
	const [file, root] = await Promise.all([
		env.canonicalPath(absolute.value, context),
		env.canonicalPath(input.rootDir, context),
	]);
	if (!file.ok || !root.ok || file.value === root.value) return EMPTY;

	// The folders between the file's folder and the working folder, nearest first; a file outside the working folder
	// (a symlink escaping it included) never reaches the working folder on the way up and gets nothing.
	const folders: string[] = [];
	let dir = await parent(env, file.value, context);
	while (dir !== undefined && dir !== root.value) {
		folders.push(dir);
		dir = await parent(env, dir, context);
	}
	// Walked up to the file system root without reaching the working folder: the file is outside it.
	if (dir !== root.value || folders.length === 0) return EMPTY;

	const candidates: { readonly directory: string; readonly path: string }[] = [];
	for (const directory of folders) {
		for (const name of config.fileNames) {
			const path = await env.joinPath([directory, name], context);
			if (!path.ok) continue;
			const exists = await env.exists(path.value, context);
			if (exists.ok && exists.value) {
				candidates.push({ directory, path: path.value });
				break;
			}
		}
	}
	candidates.reverse();

	const injectedFiles: InjectedFileInfo[] = [];
	const errors: { path: string; error: unknown }[] = [];
	let injectedText = "";
	let budget = config.maxBytesPerRead;
	for (const { directory, path } of candidates) {
		if (input.cache.has(input.sessionKey, directory)) continue;
		if (budget <= 0) break;
		// The file the agent read is already in the result: its own content is not injected a second time.
		const canonical = await env.canonicalPath(path, context);
		if (canonical.ok && canonical.value === file.value) continue;
		const read = await env.readTextFile(path, context);
		if (!read.ok) {
			errors.push({ path, error: read.error });
			continue;
		}
		const truncated = truncateBytes(read.value, Math.min(config.maxBytesPerFile, budget));
		injectedFiles.push({
			absolutePath: path,
			directory,
			truncated: truncated.truncated,
			originalBytes: truncated.originalBytes,
			injectedBytes: truncated.resultBytes,
		});
		injectedText += formatDirectoryContext({ absolutePath: path, content: truncated.result, truncated: truncated.truncated });
		input.cache.mark(input.sessionKey, directory);
		budget -= truncated.resultBytes;
	}
	return { injectedText, injectedFiles, errors };
}

/** `path`'s parent folder on `env`; `undefined` at the file system root. */
async function parent(env: ExecutionEnv, path: string, context: Context): Promise<string | undefined> {
	const joined = await env.joinPath([path, ".."], context);
	if (!joined.ok || joined.value === path) return undefined;
	return joined.value;
}

/** `content` cut to at most `maxBytes` UTF-8 bytes without splitting a code point. */
export function truncateBytes(
	content: string,
	maxBytes: number,
): { result: string; truncated: boolean; originalBytes: number; resultBytes: number } {
	const encoder = new TextEncoder();
	const bytes = encoder.encode(content);
	if (bytes.byteLength <= maxBytes) {
		return { result: content, truncated: false, originalBytes: bytes.byteLength, resultBytes: bytes.byteLength };
	}
	const decoder = new TextDecoder("utf-8", { fatal: false });
	let decoded = decoder.decode(bytes.subarray(0, maxBytes));
	while (decoded.endsWith("\uFFFD")) decoded = decoded.slice(0, -1);
	return { result: decoded, truncated: true, originalBytes: bytes.byteLength, resultBytes: encoder.encode(decoded).byteLength };
}

/** The block appended to a read result for one AGENTS.md file, in the pi extension's format. */
export function formatDirectoryContext(input: {
	readonly absolutePath: string;
	readonly content: string;
	readonly truncated: boolean;
}): string {
	const notice = input.truncated
		? `\n\n[Note: Content was truncated to save context window space. For full context, please read the file directly: ${input.absolutePath}]`
		: "";
	return `\n\n[Directory Context: ${input.absolutePath}]\n${input.content}${notice}`;
}
