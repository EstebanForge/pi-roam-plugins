// The file an answer names that a person would open to look at: a page, a picture, a document, a table. Not code: that is
// for the changes.
const SHOWN = /\.(?:md|markdown|html?|pdf|png|jpe?g|gif|webp|svg|csv|txt|mp4|webm|mov|mp3|wav)$/i;

/** The last such path in `answer`'s own words, quoted as code or linked; `undefined` for none. */
export function fileIn(answer: string): string | undefined {
	const words = answer.replace(/^```[\s\S]*?^```/gm, "");
	const named = [...words.matchAll(/`([^`\n]+)`|\]\(([^)\s]+)\)/g)].map(([, code, link]) =>
		(code ?? link ?? "").trim(),
	);
	return named.findLast((path) => SHOWN.test(path) && !/^[a-z][a-z+.-]*:/i.test(path) && !/[*{}<>|]/.test(path));
}
