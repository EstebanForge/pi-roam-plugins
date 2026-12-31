// What a drawing in an answer offers the person, for `estebanforge.replies`: its next steps, which are the replies over
// the message box then, and whether it waits for a form or a choice. Read from the answer's text. With that plugin off
// nothing asks, and the drawing has its next steps in it as buttons.
//
// A copy of `AnswerOffers` in plugins/replies/contract.worker.ts, as a plugin's build takes nothing from a folder beside
// it. `test/offers.test.ts` holds the two to each other.
import { plugin } from "@earendil-works/pi-roam/v1";
import { kindOf } from "./source.ts";

export type Offered = { readonly steps: readonly string[]; readonly asks: boolean };
export type AnswerOffers = { offers(answer: string): Offered | undefined };
export const AnswerOffers = plugin("estebanforge.replies").registry<AnswerOffers, readonly AnswerOffers[]>(
	"answer-offers",
	{ version: 1 },
);

const TEXT = String.raw`"(?:[^"\\\n]|\\.)*"`;
const LIST = String.raw`\[\s*((?:${TEXT}\s*,?\s*)*)\]`;

/** What `answer` offers; `undefined` when it draws nothing. */
export function offeredIn(answer: string): Offered | undefined {
	const drawings = [...answer.matchAll(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1/gm)]
		.map(([, , code = ""]) => code)
		.filter((code) => kindOf(code, false) === "drawing");
	if (drawings.length === 0) return undefined;
	const lists = drawings.map(stepsIn);
	return {
		// Steps worked out as it is drawn can't be read here: they stay where they are drawn, and all others with them.
		steps: lists.includes(undefined) ? [] : [...new Set(lists.flatMap((list) => list ?? []))],
		asks: drawings.some((code) => /\b(?:Form|Choices)\(/.test(withoutTexts(code))),
	};
}

/** The texts of every `Ask` in `code`; `undefined` where one's aren't written out. */
function stepsIn(code: string): string[] | undefined {
	const steps: string[] = [];
	const asks = [...code.matchAll(new RegExp(String.raw`\bAsk\(\s*(?:${LIST}|(\w+))\s*\)`, "g"))];
	if (asks.length < (withoutTexts(code).match(/\bAsk\(/g)?.length ?? 0)) return undefined;
	for (const [, written, name] of asks) {
		const list = written ?? new RegExp(String.raw`^${name}\s*=\s*${LIST}\s*$`, "m").exec(code)?.[1];
		if (list === undefined) return undefined;
		for (const [text] of list.matchAll(new RegExp(TEXT, "g"))) {
			try {
				steps.push(String(JSON.parse(text)).trim());
			} catch {
				return undefined;
			}
		}
	}
	return steps.filter((step) => step !== "");
}

/** The texts of a drawing are no calls. */
const withoutTexts = (code: string) => code.replace(new RegExp(TEXT, "g"), '""');
