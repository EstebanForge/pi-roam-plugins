// The code blocks of the agent's answers that are drawings, found in the page as it changes. Pi gives a plugin no part
// in an answer, so a drawing stands inside its block's own element: it goes when the block goes, and without this plugin
// the block is there as it was written.
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { choiceIn, kindOf, type Reply, replyIn } from "./source.ts";

/** A block to draw, and where. */
export type Place = {
	readonly key: number;
	readonly host: HTMLElement;
	readonly block: HTMLElement;
	readonly code: string;
	/** Its answer still writes it. */
	readonly writing: boolean;
	/** What its form was last answered with, by a message further down the conversation. */
	readonly reply: Reply | undefined;
	/** The choice last made in it, as a message further down says it. */
	readonly picked: string | undefined;
	readonly conversation: string;
	readonly session: string | undefined;
};

const BLOCKS = "[data-transcript-answer] [data-transcript-markdown] [data-code-snippet]";
/** A block of one line looks the same written and being written: it is written once it stayed as it is this long. */
const SETTLES_MS = 1_000;
/** As near as this to its end, a conversation is at it: Pi's own measure (`list/plain-list.tsx`). */
const AT_END = 4;
/** A drawing has found its measure by then. */
const STANDS_MS = 400;
let keys = 0;

export function usePlaces(): readonly Place[] {
	const [places, setPlaces] = useState<readonly Place[]>([]);
	useEffect(() => {
		let again: ReturnType<typeof setTimeout> | undefined;
		const known = new Map<HTMLElement, Place>();
		const inked = new WeakMap<Element, string>();
		const lines = new WeakMap<HTMLElement, { readonly text: string; readonly since: number }>();
		/** Whether `block`, of the one line `text`, may still be written; looks again when it can be told. */
		const unsettled = (block: HTMLElement, text: string): boolean => {
			const line = lines.get(block);
			if (line?.text !== text) lines.set(block, { text, since: performance.now() });
			else if (performance.now() - line.since >= SETTLES_MS) return false;
			clearTimeout(again);
			again = setTimeout(look, SETTLES_MS + 50);
			return true;
		};
		const look = () => {
			let changed = false;
			const fresh: Place[] = [];
			const seen = new Set<HTMLElement>();
			for (const block of document.querySelectorAll<HTMLElement>(BLOCKS)) {
				const code = block.querySelector("pre code");
				const transcript = block.closest<HTMLElement>("[data-transcript]");
				if (code === null || transcript === null) continue;
				const text = code.textContent ?? "";
				// Pi marks the complete lines of a block only while it is written.
				const writing =
					code.querySelector("[data-line-complete]") !== null ||
					(!text.includes("\n") && kindOf(text, true) !== "code" && unsettled(block, text));
				const kind = kindOf(text, writing);
				if (kind === "code") {
					delete block.dataset.visualsVisual;
					continue;
				}
				if (kind === "maybe") {
					block.dataset.visualsVisual = "maybe";
					continue;
				}
				seen.add(block);
				const before = known.get(block);
				// Only a form or a choice is answered by a message: no other drawing reads them, at every change of the page.
				const answered = !writing && (text.includes("Form(") || text.includes("Choices("));
				const said = answered ? after(block, transcript) : [];
				const reply = said.map((one) => replyIn(text, one)).find((one) => one !== undefined);
				const picked = said.map((one) => choiceIn(text, one)).find((one) => one !== undefined);
				if (
					before?.code === text &&
					before.writing === writing &&
					before.picked === picked &&
					JSON.stringify(before.reply) === JSON.stringify(reply)
				)
					continue;
				let host = before?.host;
				if (host === undefined) {
					host = document.createElement("div");
					host.dataset.visualsVisualHost = "";
					// Elanor's word for where running text ends: its room between paragraphs stays out of the parts.
					host.dataset.textContext = "ui";
				}
				const place: Place = {
					key: before?.key ?? keys++,
					host,
					block,
					code: text,
					writing,
					reply,
					picked,
					conversation: transcript.dataset.transcript ?? "",
					session: sessionOf(block),
				};
				known.set(block, place);
				if (before === undefined) fresh.push(place);
				changed = true;
			}
			for (const [block, { host }] of known)
				if (!seen.has(block)) {
					host.remove();
					known.delete(block);
					changed = true;
				}
			// At once, before the page is laid out: a transcript keeps its place by its rows' heights, and must not see a
			// block without its drawing.
			if (changed) {
				const held = fresh.map(({ block }) => block.offsetHeight);
				keepEnds(fresh.map(({ block }) => block));
				// As high as its source was until it is drawn: a part measures itself before all of them are there.
				for (const [at, { block, host }] of fresh.entries()) {
					block.style.minBlockSize = `${held[at]}px`;
					block.append(host);
					block.dataset.visualsVisual = "drawn";
				}
				flushSync(() => setPlaces([...known.values()]));
				// Then no less than it stands at first: a slider gives up a line for a frame while it finds its place, which Pi's
				// list would take for the reader's move as well.
				const stands = fresh.map(({ host }) => host.offsetHeight);
				for (const [at, { block }] of fresh.entries()) block.style.minBlockSize = `${stands[at]}px`;
				setTimeout(() => {
					for (const { block } of fresh) block.style.removeProperty("min-block-size");
				}, STANDS_MS);
			}
			for (const { host, writing } of known.values()) if (writing) keepInk(host, inked);
		};
		const page = new MutationObserver((changes) => {
			// What a drawing changes in itself is no news.
			if (changes.some(({ target }) => !(target.parentElement?.closest("[data-visuals-visual-host]") ?? false)))
				look();
			else for (const { host, writing } of known.values()) if (writing) keepInk(host, inked);
		});
		page.observe(document.body, { childList: true, characterData: true, subtree: true });
		queueMicrotask(look);
		return () => {
			page.disconnect();
			clearTimeout(again);
			for (const { block, host } of known.values()) {
				host.remove();
				delete block.dataset.visualsVisual;
			}
		};
	}, []);
	return places;
}

/**
 * A conversation shown at its end stays there while what is in it, at `changing`, becomes a drawing or a picture. The browser keeps the row at the top in its
 * place as heights change, by a small step up; Pi takes that for the reader's own and lets go of the end, so the chat would
 * open in the middle. At the end there is nobody's place to keep, so the browser doesn't until the next frame has passed.
 */
export function keepEnds(changing: readonly HTMLElement[]): void {
	const lists = new Set(changing.map((one) => one.closest<HTMLElement>("[data-transcript-scroller]")));
	for (const list of lists) {
		if (list === null || list.scrollHeight - list.clientHeight - list.scrollTop > AT_END) continue;
		list.style.overflowAnchor = "none";
		requestAnimationFrame(() => requestAnimationFrame(() => list.style.removeProperty("overflow-anchor")));
	}
}

/** What `messages` after `block`, in its transcript, say: the latest first. */
function after(block: HTMLElement, transcript: HTMLElement): readonly string[] {
	return [...transcript.querySelectorAll<HTMLElement>("[data-transcript-user]")]
		.filter((message) => (block.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
		.map((message) => message.textContent ?? "")
		.reverse();
}

/** Tells every element with words in `host` its own colour, again when its look changes (see `visuals.module.css`). */
function keepInk(host: HTMLElement, inked: WeakMap<Element, string>): void {
	const found: [HTMLElement, string][] = [];
	for (const element of host.querySelectorAll<HTMLElement>("*")) {
		const look = element.getAttribute("class") ?? "";
		if (inked.get(element) === look || ![...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE))
			continue;
		inked.set(element, look);
		found.push([element, getComputedStyle(element).color]);
	}
	for (const [element, color] of found) element.style.setProperty("--visuals-ink", color);
}

/** The session `element` shows in: the coding app's frame, or a session's own view. */
export function sessionOf(element: HTMLElement): string | undefined {
	return (
		element.closest<HTMLElement>("[data-transcript-session]")?.dataset.transcriptSession ??
		element.closest<HTMLElement>("[data-coding-session]")?.dataset.codingSession
	);
}
