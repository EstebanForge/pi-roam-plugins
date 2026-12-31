// What a notification says, from what an agent answered: one short plain line, with nothing in it that looks like a key.

/** What fits on a lock screen before it is cut. */
const LINE = 140;

/** Names that are followed by something secret. */
const SECRET =
	/\b(pass(?:word|phrase|code)?|secret|token|api[ _-]?key|bearer|pin|code)\b(\s*(?:is|=|:)\s*|\s+)(["'`]?)(\S{4,})/gi;
/** Long runs of letters and numbers that no word is. */
const LONG = /[A-Za-z0-9_\-+/=.]{16,}/g;
const HIDDEN = "•••";

/** Whether `value` is only what is said of a password, not the password. */
const isSaid = (name: string, between: string, value: string): boolean =>
	!/\d/.test(value) && (/^(code|pin)$/i.test(name) || !/[:=]/.test(between));

const looksSecret = (run: string): boolean =>
	/^(sk|pk|rk|ghp|gho|ghs|github_pat|xox[a-z]|AKIA|eyJ|glpat|npm)[-_A-Za-z0-9]/.test(run) ||
	(/\d/.test(run) && /[A-Za-z]/.test(run) && !/[/.]/.test(run) && !/^[a-z0-9]+(-[a-z0-9]{1,15})+$/.test(run));

/** `text` without what looks like a password or a key. */
export const safe = (text: string): string =>
	text
		.replace(SECRET, (whole, name: string, between: string, quote: string, value: string) =>
			isSaid(name, between, value) ? whole : `${name}${between}${quote}${HIDDEN}`,
		)
		// An address carries its secrets behind the name of its host.
		.replace(/\bhttps?:\/\/([^\s/)\]>]+)[^\s)\]>]*/g, "$1")
		.replace(LONG, (run) => (looksSecret(run) ? HIDDEN : run));

/** Markdown as it is read aloud: no signs, no blocks of code or drawings, no tables. */
const plain = (markdown: string): string[] =>
	markdown
		.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(^\1[ \t]*$|$(?![\s\S]))/gm, "\n")
		.split("\n")
		.filter((line) => !/^\s*(\||[-*_]{3,}\s*$|<|#)/.test(line))
		.map((line) =>
			line
				.replace(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?(?:\[[ x]\]\s+)?/, "")
				.replace(/!\[[^\]]*\]\([^)]*\)/g, "")
				.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
				.replace(/(\*\*|__|\*|`|~~)/g, "")
				.replace(/\s+/g, " ")
				.trim(),
		)
		.filter((line) => line !== "");

/** A heading of an answer, where it is all there is. */
const headings = (markdown: string): string[] =>
	[...markdown.matchAll(/^#+\s+(.+)$/gm)].map(([, words]) => words as string);

const sentencesOf = (line: string): string[] => line.split(/(?<=[.!?…])\s+(?=[\p{Lu}\p{N}"“(])/u);

const cut = (line: string): string => {
	if (line.length <= LINE) return line;
	const short = line.slice(0, LINE - 1);
	const space = short.lastIndexOf(" ");
	return `${short.slice(0, space > LINE / 2 ? space : undefined).replace(/[\s,;:–-]+$/, "")}…`;
};

/** An answer in one line: how it begins. */
export function lineOf(markdown: string): string {
	const lines = plain(markdown);
	return cut(safe(lines.flatMap(sentencesOf)[0] ?? headings(markdown)[0] ?? ""));
}
