// Where the words to mark stand in an answer as the page shows it. Pure, so tests read it without a page.

/** A stretch of a text: from `start` up to `end`. */
export type Stretch = { readonly start: number; readonly end: number };

/** Fewer letters than this could be anywhere. */
const LETTERS_MIN = 6;
const LETTER = /[\p{L}\p{N}]/u;

/**
 * Where `words` last stand in `shown`; `undefined` where they don't. `words` are quoted from the answer's Markdown, so
 * only letters and digits are compared: its signs and line breaks are not in what the page shows.
 */
export function placeOf(shown: string, words: string): Stretch | undefined {
	// A link shows its words, not its address.
	const said = words.replace(/\]\([^)\s]*\)/g, "]");
	const sought = lettersOf(said).text;
	if (sought.length < LETTERS_MIN) return undefined;
	const { text, at } = lettersOf(shown);
	const found = text.lastIndexOf(sought);
	if (found < 0) return undefined;
	const start = at[found] as number;
	let end = (at[found + sought.length - 1] as number) + 1;
	// The sentence's own end ("?", "!)") belongs to it.
	if (/[^\p{L}\p{N}\s]$/u.test(said))
		while (end < shown.length && /[^\p{L}\p{N}\s]/u.test(shown[end] as string)) end++;
	return { start, end };
}

/** The letters and digits of `text` in one case, and where each code unit of them is in it. */
function lettersOf(text: string): { readonly text: string; readonly at: readonly number[] } {
	let letters = "";
	const at: number[] = [];
	let index = 0;
	for (const char of text) {
		if (LETTER.test(char)) {
			const low = char.toLowerCase();
			letters += low;
			// Its last unit, so an end after it never cuts a pair in two.
			for (let unit = 0; unit < low.length; unit++) at.push(unit === 0 ? index : index + char.length - 1);
		}
		index += char.length;
	}
	return { text: letters, at };
}
