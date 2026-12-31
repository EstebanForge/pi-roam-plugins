// What the agent can do here besides its work on files, for whoever suggests what to ask of it: the groups of tools it
// has, each in its plugin's own words. So a plugin nobody thought of here is known too, as soon as it is on.
type Named = { readonly name: string; readonly description: string };
type Tool = { readonly name: string; readonly namespace?: Named };
export type Able = {
	readonly callable: readonly Tool[];
	readonly extensions: readonly { readonly namespace?: Named; readonly tools?: readonly Tool[] }[];
};

/** How much of a group's words is quoted, and how much of all groups. */
const ONE_MAX = 220;
const ALL_MAX = 6_000;
/** Tools that set a group up, which nobody asks for in a conversation's course. */
const SETS_UP = new Set(["config", "configure", "switch"]);

/** A line for each group of tools `agent` can call: what it is for, and its tools by name. */
export function abilities({ callable, extensions }: Able): string[] {
	const groupOf = new Map<string, Named>();
	for (const { namespace, tools } of extensions)
		for (const tool of tools ?? []) {
			const group = tool.namespace ?? namespace;
			if (group !== undefined && !groupOf.has(tool.name)) groupOf.set(tool.name, group);
		}
	const groups = new Map<string, { readonly description: string; readonly tools: string[] }>();
	for (const { name } of callable) {
		const group = groupOf.get(name);
		if (group === undefined) continue;
		const own = name.startsWith(`${group.name}__`) ? name.slice(group.name.length + 2) : name;
		if (SETS_UP.has(own)) continue;
		const known = groups.get(group.name) ?? { description: group.description, tools: [] };
		known.tools.push(own);
		groups.set(group.name, known);
	}
	const lines: string[] = [];
	let room = ALL_MAX;
	for (const { description, tools } of groups.values()) {
		const words = description.replace(/\s+/g, " ").trim();
		const line = `${words.length > ONE_MAX ? `${words.slice(0, ONE_MAX)}…` : words} (${tools.join(", ")})`;
		if (line.length > room) continue;
		room -= line.length;
		lines.push(line);
	}
	return lines;
}
