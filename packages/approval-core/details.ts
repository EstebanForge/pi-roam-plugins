// Parses an approval card's raw summary string into structured metadata rows, warning notes, and optional code blocks.
// Keeps unknown text and nested JSON intact so nothing the user must approve is hidden or lost.

export type DetailRow = {
	readonly label: string;
	readonly value: string;
	/** Optional shorter display value (for long digests like commit/staged hashes). */
	readonly shortValue?: string;
	readonly mono?: boolean;
};

export type CodeBlock = {
	readonly label: string;
	readonly content: string;
};

export type ParsedSummary = {
	readonly rows: readonly DetailRow[];
	readonly warnings: readonly string[];
	readonly codeBlocks: readonly CodeBlock[];
};

// Keys are short identifier-like labels ("repo", "issue_key", "state at approval"), never URL schemes.
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9 _-]{0,27}$/;
const URL_SCHEMES = new Set(["http", "https", "mailto", "ftp", "ssh"]);

const WARNING_PATTERN = /\b(permanent|cannot be undone|irreversible|confirm only if)\b/i;

function formatScalar(value: unknown): string {
	if (value === null) return "null";
	if (typeof value === "string") return value;
	if (typeof value === "boolean" || typeof value === "number") return String(value);
	return JSON.stringify(value);
}

function shortenStateDigest(value: string): string | undefined {
	const match = /^([a-z]+)\s+([0-9a-f]{12,})$/i.exec(value.trim());
	if (!match) return undefined;
	return `${match[1]} ${match[2]!.slice(0, 10)}`;
}

function isMonoKey(key: string): boolean {
	return key === "repo" || key === "branch" || key === "ts" || key === "message" || key === "id" || key === "task" || key === "comment" || key === "state at approval";
}

function pushJsonObject(obj: Record<string, unknown>, rows: DetailRow[], codeBlocks: CodeBlock[]): void {
	const nested: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(obj)) {
		if (value === undefined) continue;
		if (typeof value === "object" && value !== null) {
			nested[key] = value;
			continue;
		}
		const text = formatScalar(value);
		if (text.includes("\n") || text.length > 160) {
			codeBlocks.push({ label: key, content: text });
		} else {
			rows.push({ label: key, value: text, mono: isMonoKey(key) });
		}
	}
	if (Object.keys(nested).length > 0) {
		codeBlocks.push({ label: "Details", content: JSON.stringify(nested, null, 2) });
	}
}

function parseKeyValueLine(line: string): DetailRow | undefined {
	const idx = line.indexOf(":");
	if (idx <= 0 || idx > 28) return undefined;
	const rawKey = line.slice(0, idx).trim();
	const key = rawKey.toLowerCase();
	const value = line.slice(idx + 1).trim();
	if (!KEY_PATTERN.test(rawKey) || URL_SCHEMES.has(key) || value === "") return undefined;
	const shortValue = key === "state at approval" ? shortenStateDigest(value) : undefined;
	return {
		label: rawKey,
		value,
		...(shortValue === undefined ? {} : { shortValue }),
		mono: isMonoKey(key),
	};
}

/** Splits raw summary text (mixed JSON, `key: value` lines, `blocks:` blobs, and warnings) into structured sections. */
export function parseApprovalSummary(summary: string): ParsedSummary {
	const trimmed = summary.trim();
	if (trimmed === "") return { rows: [], warnings: [], codeBlocks: [] };

	const rows: DetailRow[] = [];
	const warnings: string[] = [];
	const codeBlocks: CodeBlock[] = [];

	const sections = trimmed.split(/\n{2,}/);
	for (const section of sections) {
		const block = section.trim();
		if (block === "") continue;

		if (block.startsWith("{") || block.startsWith("[")) {
			try {
				const parsed: unknown = JSON.parse(block);
				if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
					pushJsonObject(parsed as Record<string, unknown>, rows, codeBlocks);
					continue;
				}
				codeBlocks.push({ label: "Details", content: JSON.stringify(parsed, null, 2) });
				continue;
			} catch {
				// Not valid JSON; fall through to line-by-line parsing.
			}
		}

		const lines = block.split("\n");
		const plainLines: string[] = [];
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]!.trim();
			if (line === "") continue;

			if (line.toLowerCase() === "blocks:") {
				const rest = lines.slice(i + 1).join("\n").trim();
				if (rest !== "") codeBlocks.push({ label: "Blocks", content: rest });
				break;
			}

			// Handle pipe-delimited pairs like "channel: C123  |  ts: 1234.56".
			if (line.includes(" | ")) {
				const parts = line.split(/\s*\|\s*/);
				const parsedParts = parts.map((part) => parseKeyValueLine(part));
				if (parsedParts.every((p) => p !== undefined)) {
					for (const row of parsedParts) rows.push(row);
					continue;
				}
			}

			const kv = parseKeyValueLine(line);
			if (kv !== undefined) {
				rows.push(kv);
				continue;
			}

			if (WARNING_PATTERN.test(line)) {
				warnings.push(line);
				continue;
			}

			plainLines.push(lines[i]!);
		}

		if (plainLines.length > 0) {
			const text = plainLines.join("\n").trim();
			if (text !== "") {
				if (text.length <= 120 && !text.includes("\n")) {
					rows.push({ label: "Note", value: text });
				} else {
					codeBlocks.push({ label: "Details", content: text });
				}
			}
		}
	}

	return { rows, warnings, codeBlocks };
}

/** True when a tool name looks destructive (delete/remove) so the card uses negative semantic styling. */
export function isDestructiveTool(tool: string): boolean {
	return /\b(delete|remove|destroy|purge)\b/i.test(tool.replaceAll("_", " "));
}
