// Reading and renaming the session's own workspace, through the same Workspace rename tick the built-in `rename` tool
// uses (as the session's agents).

import { type Context, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";

/** The session's current name, or undefined when it cannot be read. */
export async function currentSessionName(session: string, context: Context): Promise<string | undefined> {
	try {
		return await chord(async (ctx) => {
			const ref = await ctx.get(Workspace, { workspace: session as never });
			try {
				return ref.info.value.name;
			} finally {
				ref.release();
			}
		}, context);
	} catch {
		return undefined;
	}
}

/** Renames the session to `name`; false when the rename was refused (no Rename tick, or the name was rejected). */
export async function renameSession(session: string, name: string, context: Context): Promise<boolean> {
	try {
		await chord(async (ctx) => {
			const ref = await ctx.get(Workspace, { workspace: session as never });
			try {
				const rename = withTicks(ref, "rename");
				if (rename === undefined) throw new Error("the session's agents may not rename it");
				await rename.setName({ name }, ctx);
			} finally {
				ref.release();
			}
		}, context);
		return true;
	} catch {
		return false;
	}
}

/** Most characters a session name takes (NAME_MAX). */
export const SESSION_NAME_MAX = 200;

/**
 * The name a `/name <text>` chat command asks for, cleaned (control characters and runs of whitespace collapsed, cut
 * to 200), or undefined when `said` is not that command or carries no name. Matches only a whole message.
 */
export function parseNameCommand(said: string): string | undefined {
	const match = /^\/name(?:\s+([\s\S]*))?$/.exec(said.trim());
	if (match === null) return undefined;
	const raw = (match[1] ?? "").replace(/[\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim();
	if (raw === "") return undefined;
	if (raw.length <= SESSION_NAME_MAX) return raw;
	const end = /[\uD800-\uDBFF]/.test(raw[SESSION_NAME_MAX - 1] ?? "") ? SESSION_NAME_MAX - 1 : SESSION_NAME_MAX;
	return raw.slice(0, end).trimEnd();
}

/**
 * The `/name <text>` command in a user message's content, from the text blocks after the sender block (each block on its
 * own: a chat digest or a mention expansion block never joins the command). A sender block that is not a person's, and
 * a message without the command, give undefined.
 */
export function nameCommandOfMessage(content: unknown): string | undefined {
	if (typeof content === "string") return parseNameCommand(content);
	if (!Array.isArray(content)) return undefined;
	const texts = content
		.filter((block): block is { type: "text"; text: string } => typeof block === "object" && block !== null && (block as { type?: unknown }).type === "text" && typeof (block as { text?: unknown }).text === "string")
		.map((block) => block.text);
	let start = 0;
	if (texts.length > 0 && /^<sender\b/.test(texts[0]!.trim())) {
		if (!/kind="person"/.test(texts[0]!)) return undefined;
		start = 1;
	}
	for (const text of texts.slice(start)) {
		const name = parseNameCommand(text);
		if (name !== undefined) return name;
	}
	return undefined;
}
