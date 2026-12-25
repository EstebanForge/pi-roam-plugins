// The CodeGraph tools: the eight codegraph_* tools proxying `codegraph serve --mcp` for the session's working folder
// (or a projectPath under it), plus codegraph_reindex for the manual init/sync the pi extension exposed as commands.

import { isAbsolute as isAbsolutePath, relative as relativePath, resolve as resolvePath } from "node:path";
import { bool, num, obj, oneOf, opt, str } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import {
	callCodeGraphTool,
	hasIndex,
	lastIndexActionFor,
	reindex,
	sanitizeDiagnostic,
	setLastIndexAction,
	type CodeGraphToolName,
} from "./lib/codegraph.ts";

export const GUIDANCE = [
	"CodeGraph answers structural code questions from a local index of the workspace: symbol search, one symbol's details with callers and callees, the indexed file tree, callers, callees, impact radius, multi-symbol source, and index status.",
	"Use codegraph_explore first for broad questions, codegraph_search for symbol-name lookup, codegraph_files for project structure, codegraph_node for a known symbol, and codegraph_callers or codegraph_impact for flow and change impact.",
	"If codegraph_search returns no exact result, try codegraph_explore or codegraph_files or codegraph_node before falling back to grep/read; CodeGraph symbol search may miss literal constants or generated names that still exist in source text.",
	"Only use grep/read after CodeGraph is insufficient or when the user asks for literal text matching.",
	"codegraph_reindex runs the index gate by hand: action \"init\" creates the index when missing and syncs or rebuilds when present; action \"sync\" refreshes an existing index only.",
].join(" ");

const PROJECT_PATH_DESCRIPTION = "Path to a different project with .codegraph/ initialized. Defaults to the session's working folder; relative paths resolve against it.";
const KIND_VALUES = ["function", "method", "class", "interface", "type", "variable", "route", "component"] as const;

function textOut(text: string, details: Record<string, unknown> = {}) {
	return { output: [{ type: "text" as const, text }], details: details as never };
}

/** A failed tool result: the text is for the model, and the call counts as an error. */
function failOut(text: string, details: Record<string, unknown> = {}) {
	return { output: [{ type: "text" as const, text }], isError: true, details: details as never };
}

async function sessionFolder(
	harness: { readonly value: OpenHarness | undefined },
	api: { readonly conversationId: never },
	context: never,
): Promise<{ cwd: string } | { error: string }> {
	try {
		const open = harness.value;
		if (open === undefined) return { error: "no session machine is open yet" };
		const location = await open.location(conversationKey(api.conversationId), context);
		if (location === undefined) return { error: "this session works on no machine" };
		const env = await open.env(location, context);
		if (env === undefined) return { error: "this session's machine is not available" };
		const local = new NodeExecutionEnv({ cwd: "/" });
		if (env.id !== local.id) return { error: `this session works on another machine (${location.folder}); CodeGraph runs on the machine Pi Roam's server runs on` };
		return { cwd: env.cwd };
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

export function codegraphTools(harness: { readonly value: OpenHarness | undefined }) {
	const projectOf = async (args: { projectPath?: unknown }, api: { conversationId: never }, context: never) => {
		const folder = await sessionFolder(harness, api, context);
		if ("error" in folder) return { error: folder.error };
		const projectPath = typeof args.projectPath === "string" && args.projectPath !== "" ? resolvePath(folder.cwd, args.projectPath) : folder.cwd;
		// A project outside the session's working folder is only touched when it already has a .codegraph index.
		const rel = relativePath(resolvePath(folder.cwd), projectPath);
		const inside = rel === "" || (!rel.startsWith("..") && !isAbsolutePath(rel));
		if (!inside && !(await hasIndex(projectPath))) {
			return { error: `projectPath ${projectPath} is outside the session's working folder and has no .codegraph index; index it from a shell or pass a folder inside the working folder` };
		}
		return { projectPath };
	};

	const run = (name: CodeGraphToolName, description: string, parameters: Record<string, unknown>) =>
		defineTool({
			name,
			direct: true,
			description,
			parameters: parameters as never,
			execute: async (args, api, context) => {
				const resolved = await projectOf(args as { projectPath?: unknown }, api as never, context as never);
				if ("error" in resolved) return failOut(`${name}: ${resolved.error}.`, { ok: false });
				const { projectPath, ...rest } = args as Record<string, unknown>;
				try {
					let text = await callCodeGraphTool(name, resolved.projectPath, rest, context.abortSignal);
					const lastAction = lastIndexActionFor(resolved.projectPath);
					if (name === "codegraph_status" && lastAction !== undefined) {
						text += `\n\nauto-index last action: ${lastAction.action} (${lastAction.projectPath})`;
					}
					return textOut(text, { ok: true, tool: name, project: resolved.projectPath });
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					return failOut(`${name} failed: ${message}`, { ok: false, tool: name, project: resolved.projectPath });
				}
			},
		});

	const search = run(
		"codegraph_search",
		"Quick symbol search by name. Returns locations only.",
		obj({
			query: str({ description: "Symbol name or partial name." }),
			kind: opt(oneOf(...KIND_VALUES)),
			limit: opt(num({ description: "Maximum results (default 10)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const callers = run(
		"codegraph_callers",
		"Find all functions or methods that call a specific symbol.",
		obj({
			symbol: str({ description: "The symbol name." }),
			limit: opt(num({ description: "Maximum results (default 20)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const callees = run(
		"codegraph_callees",
		"Find all functions or methods that a specific symbol calls.",
		obj({
			symbol: str({ description: "The symbol name." }),
			limit: opt(num({ description: "Maximum results (default 20)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const impact = run(
		"codegraph_impact",
		"Analyze the impact radius of changing a symbol.",
		obj({
			symbol: str({ description: "The symbol name." }),
			depth: opt(num({ description: "Traversal depth (default 2)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const explore = run(
		"codegraph_explore",
		"Return source for several related symbols grouped by file.",
		obj({
			query: str({ description: "Specific symbols, files, or code terms to explore." }),
			maxFiles: opt(num({ description: "Maximum files (default 12)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const node = run(
		"codegraph_node",
		"Get one symbol's details plus callers and callees trail.",
		obj({
			symbol: str({ description: "The symbol name." }),
			includeCode: opt(bool({ description: "Include the symbol's source (default false)." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);
	const status = run(
		"codegraph_status",
		"Get CodeGraph index status.",
		obj({ projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })) }),
	);
	const files = run(
		"codegraph_files",
		"Get project file structure from the CodeGraph index.",
		obj({
			path: opt(str({ description: "Root-relative POSIX prefix, e.g. src/components." })),
			pattern: opt(str({ description: "Glob pattern to filter files." })),
			format: opt(oneOf("tree", "flat", "grouped", { description: "Output format (default tree)." })),
			includeMetadata: opt(bool({ description: "Include file metadata (default true)." })),
			maxDepth: opt(num({ description: "Maximum tree depth." })),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
	);

	const reindexTool = defineTool({
		name: "codegraph_reindex",
		direct: true,
		description:
			"Index or refresh the CodeGraph index for a project by hand. action \"init\" creates the index when missing and syncs or rebuilds it when present; action \"sync\" refreshes an existing index only (it never creates or rebuilds).",
		parameters: obj({
			action: oneOf("init", "sync", { description: "init (create if missing, else sync/rebuild) or sync (existing index only)." }),
			projectPath: opt(str({ description: PROJECT_PATH_DESCRIPTION })),
		}),
		execute: async (args, api, context) => {
			const resolved = await projectOf(args as { projectPath?: unknown }, api as never, context as never);
			if ("error" in resolved) return failOut(`codegraph_reindex: ${resolved.error}.`, { ok: false });
			const action = args.action === "sync" ? "sync" : "init";
			try {
				const result = await reindex(resolved.projectPath, action, undefined, context.abortSignal);
				setLastIndexAction({ action: result.action, projectPath: resolved.projectPath, source: "manual" });
				const ok = result.code === 0;
				const lines = [`codegraph_reindex ${action}: ${result.action} (${resolved.projectPath})`];
				const stderr = sanitizeDiagnostic(result.stderr.trim());
				if (stderr !== "") lines.push(stderr);
				const out = ok ? textOut(lines.join("\n"), { ok, action: result.action, project: resolved.projectPath }) : failOut(lines.join("\n"), { ok, action: result.action, project: resolved.projectPath });
				return out;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return failOut(`codegraph_reindex failed: ${message}`, { ok: false, project: resolved.projectPath });
			}
		},
	});

	return [search, callers, callees, impact, explore, node, status, files, reindexTool];
}
