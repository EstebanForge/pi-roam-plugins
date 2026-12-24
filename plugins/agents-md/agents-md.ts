// Pi reads AGENTS.md from `~/.config/pi` and from the working folder's parents, not from the agent-home folder
// (`~/.agents`), where shared agent files and skills live. This section reads that folder's file on the server's machine
// and on the machine the session works on, at each request, so an edit reaches the next request. Tagged as
// `project_instructions` like Pi's own AGENTS.md sections, so the model reads both the same way.

import type { Context } from "@earendil-works/pi-roam/v1";
import { type ExecutionEnv, NodeExecutionEnv, section } from "@earendil-works/pi-roam/v1/worker";

/** The folder whose AGENTS.md reaches the prompt. */
export const AGENTS_HOME = "~/.agents";

/** The names looked for, in pi's order (`pi.prompt`'s `NAMES`): the first readable one is taken. */
export const NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

/** A byte-order mark: Node's UTF-8 decoding of a whole file keeps it. */
const BOM = "\uFEFF";

/** One file as the prompt gets it: its full path and its text. */
export type AgentsFile = { readonly path: string; readonly text: string };

/** The server's machine, read by this worker (it runs there). */
const SERVER = new NodeExecutionEnv({ cwd: "/" });

/**
 * The `agents_home` section: the files `~/.agents` holds on `server`'s machine and on the request's machine (`env`),
 * each tagged as `project_instructions`; none, left out.
 */
export function agentsHomeSection(server: ExecutionEnv = SERVER) {
	return section("agents_home", async ({ env }, context) => {
		const files = await readAgentsHome(server, env, context);
		return files.length === 0 ? undefined : files.map(tagged).join("\n\n");
	});
}

/**
 * The agent-home files on `server` and `env` (`env` left out: the server's only). The same file read twice (This
 * device through two environments) is kept once.
 */
export async function readAgentsHome(
	server: ExecutionEnv,
	env: ExecutionEnv | undefined,
	context: Context,
): Promise<readonly AgentsFile[]> {
	const found = await Promise.all([fileIn(server, context), env === undefined ? undefined : fileIn(env, context)]);
	const files: AgentsFile[] = [];
	const seen = new Set<string>();
	for (const file of found) {
		if (file === undefined || file.text === "") continue;
		const key = `${file.path}\u0000${file.text}`;
		if (seen.has(key)) continue;
		seen.add(key);
		files.push(file);
	}
	return files;
}

/** `fs`'s agent-home file: the first of `NAMES` that reads as a text file; none: `undefined`. */
async function fileIn(fs: ExecutionEnv, context: Context): Promise<AgentsFile | undefined> {
	const folder = await fs.absolutePath(AGENTS_HOME, context);
	if (!folder.ok) return undefined;
	for (const name of NAMES) {
		const path = await fs.joinPath([folder.value, name], context);
		if (!path.ok) continue;
		const read = await fs.readTextFile(path.value, context);
		if (!read.ok) continue;
		return { path: path.value, text: read.value.startsWith(BOM) ? read.value.slice(1) : read.value };
	}
	return undefined;
}

/** `file` as the section shows it: tagged with its path, as pi's AGENTS.md sections are. */
function tagged({ path, text }: AgentsFile): string {
	return `<project_instructions path="${path}">\n${text}\n</project_instructions>`;
}
