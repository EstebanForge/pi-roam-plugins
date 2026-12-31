// Says on the page where an answer's own next steps are the replies over the message box, so that a plugin that draws
// them in the answer leaves them out there: what shows in neither place would be gone. Only where the person turned the
// replies off are they left out of both, as that says they want no next steps there.
//
// The attribute is this plugin's, `data-replies-next-steps`, on the element it is about; the nearest one holds:
// - "taken" on a conversation's transcript: next steps have their place over its message box. Those of an earlier answer
//   were there too, while they were next.
// - "left" on its latest answer: that one's own steps aren't there.
// Without it (nothing is known yet, or this plugin is off) an answer keeps its steps.
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useEffect } from "react";

const ANSWER = '[data-transcript-answer="final"]';
/** How long the steps of an answer just given may take to come up before they count as left (ms). */
const COMING = 1_500;

/**
 * Marks `conversation`. `stepsOf`: the answer whose own steps are the replies, or were; "off": the replies are off here, so
 * no answer shows any.
 */
export function useTakesNextSteps(
	session: SessionId,
	conversation: ConversationKey,
	stepsOf: number | "off" | null | undefined,
): void {
	useEffect(() => {
		if (stepsOf === undefined) return;
		const view = [
			...document.querySelectorAll<HTMLElement>(
				`[data-transcript-session="${CSS.escape(session)}"], [data-coding-session="${CSS.escape(session)}"]`,
			),
		];
		const marked = new Set<HTMLElement>();
		const mark = (element: HTMLElement, how: "taken" | "left") => {
			marked.add(element);
			if (element.dataset.repliesNextSteps !== how) element.dataset.repliesNextSteps = how;
		};
		let frame = 0;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let latest: HTMLElement | undefined;
		let since = 0;
		const look = () => {
			frame = 0;
			clearTimeout(timer);
			for (const transcript of view.flatMap((one) => [
				...one.querySelectorAll<HTMLElement>(`[data-transcript="${CSS.escape(conversation)}"]`),
			])) {
				mark(transcript, "taken");
				const last = [...transcript.querySelectorAll<HTMLElement>(`[data-transcript-user], ${ANSWER}`)].at(-1);
				const answer = last?.matches(ANSWER) ? last : undefined;
				if (answer !== latest) {
					// The person went on: they are an earlier answer's now.
					if (latest !== undefined) delete latest.dataset.repliesNextSteps;
					latest = answer;
					since = performance.now();
				}
				if (answer === undefined) continue;
				if (stepsOf === "off" || entryOf(answer) === stepsOf) delete answer.dataset.repliesNextSteps;
				else if (performance.now() - since >= COMING) mark(answer, "left");
				else timer = setTimeout(look, COMING);
			}
		};
		const soon = () => {
			frame ||= requestAnimationFrame(look);
		};
		const changes = new MutationObserver(soon);
		for (const one of view) changes.observe(one, { childList: true, subtree: true });
		look();
		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
			changes.disconnect();
			for (const element of marked) delete element.dataset.repliesNextSteps;
		};
	}, [session, conversation, stepsOf]);
}

/** The entry `answer` shows, as the transcript numbers it. */
function entryOf(answer: HTMLElement): number | undefined {
	const entry = /^entry:(\d+)$/.exec(answer.closest<HTMLElement>("[data-scroll-anchor]")?.dataset.scrollAnchor ?? "");
	return entry === null ? undefined : Number(entry[1]);
}
