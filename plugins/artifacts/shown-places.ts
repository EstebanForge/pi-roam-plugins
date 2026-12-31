// The paragraphs of the agent's answers that show files, found in the page as it changes, as the drawings are
// (`places.ts`): a paragraph whose every line is one of `shown.ts`. Its pictures stand inside it, so they go when it goes, and
// without this plugin the words and the path are there.
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { keepEnds, sessionOf } from "./places.ts";
import { type Line, lineOf } from "./shown.ts";

export type ShownPlace = {
	readonly key: number;
	readonly host: HTMLElement;
	readonly paragraph: HTMLElement;
	readonly lines: readonly Line[];
	/** More of it may come: its files are looked at already, and its words stand until it is whole. */
	readonly growing: boolean;
	readonly conversation: string;
	readonly session: string;
};

const PARAGRAPHS = "[data-transcript-answer] [data-transcript-markdown] p";
/** In a list, a table or a quotation a path is one of many things said. */
const WITHIN = "li, table, blockquote, [data-visuals-visual-host]";
/** The last paragraph of an answer that isn't known to be over is whole once it stayed as it is this long. */
const SETTLES_MS = 700;
let keys = 0;

export function useShownPlaces(): readonly ShownPlace[] {
	const [places, setPlaces] = useState<readonly ShownPlace[]>([]);
	useEffect(() => {
		let again: ReturnType<typeof setTimeout> | undefined;
		const known = new Map<HTMLElement, ShownPlace>();
		const since = new WeakMap<HTMLElement, { readonly text: string; readonly at: number }>();
		const grows = (paragraph: HTMLElement, text: string): boolean => {
			if (paragraph.nextElementSibling !== null || paragraph.closest('[data-transcript-answer="final"]') !== null)
				return false;
			const seen = since.get(paragraph);
			if (seen?.text !== text) since.set(paragraph, { text, at: performance.now() });
			else if (performance.now() - seen.at >= SETTLES_MS) return false;
			clearTimeout(again);
			again = setTimeout(look, SETTLES_MS + 50);
			return true;
		};
		const look = () => {
			const seen = new Set<HTMLElement>();
			const changing: HTMLElement[] = [];
			let changed = false;
			for (const paragraph of document.querySelectorAll<HTMLElement>(PARAGRAPHS)) {
				const lines = paragraph.closest(WITHIN) === null ? linesIn(paragraph) : undefined;
				const conversation = paragraph.closest<HTMLElement>("[data-transcript]")?.dataset.transcript;
				const session = sessionOf(paragraph);
				if (lines === undefined || conversation === undefined || session === undefined) continue;
				seen.add(paragraph);
				const text = JSON.stringify(lines);
				const growing = grows(paragraph, text);
				const before = known.get(paragraph);
				if (before !== undefined && before.growing === growing && JSON.stringify(before.lines) === text) continue;
				const host = before?.host ?? document.createElement("span");
				host.dataset.visualsShownHost = "";
				host.dataset.textContext = "ui";
				known.set(paragraph, {
					key: before?.key ?? keys++,
					host,
					paragraph,
					lines,
					growing,
					conversation,
					session,
				});
				changing.push(paragraph);
				changed = true;
			}
			for (const [paragraph, { host }] of known)
				if (!seen.has(paragraph)) {
					host.remove();
					delete paragraph.dataset.visualsShown;
					known.delete(paragraph);
					changed = true;
				}
			if (!changed) return;
			// At once, before the page is laid out, so the chat is as high from the first as it stays.
			keepEnds(changing);
			for (const paragraph of changing) {
				const place = known.get(paragraph);
				if (place !== undefined && place.host.parentElement !== paragraph) paragraph.append(place.host);
			}
			flushSync(() => setPlaces([...known.values()]));
		};
		const page = new MutationObserver((changes) => {
			// What a picture or a drawing changes in itself is no news.
			const news = changes.some(({ target }) => {
				const at = target instanceof Element ? target : target.parentElement;
				return at?.closest("[data-visuals-shown-host], [data-visuals-visual-host]") == null;
			});
			if (news) look();
		});
		page.observe(document.body, { childList: true, characterData: true, subtree: true });
		queueMicrotask(look);
		return () => {
			page.disconnect();
			clearTimeout(again);
			for (const { paragraph, host } of known.values()) {
				host.remove();
				delete paragraph.dataset.visualsShown;
			}
		};
	}, []);
	return places;
}

/** What `paragraph` shows; `undefined` where a line of it shows nothing. */
function linesIn(paragraph: HTMLElement): readonly Line[] | undefined {
	// Most have no code at all: they are passed over without reading them.
	if (paragraph.querySelector("code, [data-file-chip]") === null) return undefined;
	const rows: { before: string; path: string | undefined; after: string }[] = [
		{ before: "", path: undefined, after: "" },
	];
	const read = (node: Node): boolean => {
		const row = rows.at(-1);
		if (row === undefined) return false;
		if (node instanceof Text) {
			if (row.path === undefined) row.before += node.data;
			else row.after += node.data;
			return true;
		}
		if (!(node instanceof HTMLElement) || node.dataset.visualsShownHost !== undefined) return true;
		if (node.localName === "br") return rows.push({ before: "", path: undefined, after: "" }) > 0;
		const path = pathIn(node);
		if (path !== undefined) {
			if (row.path !== undefined) return false;
			row.path = path;
			return true;
		}
		return !node.matches("a, button, img") && [...node.childNodes].every(read);
	};
	if (![...paragraph.childNodes].every(read)) return undefined;
	const lines: Line[] = [];
	for (const { before, path, after } of rows) {
		const line = path === undefined ? undefined : lineOf(before, path, after);
		if (line === undefined) return undefined;
		lines.push(line);
	}
	return lines;
}

/** The path `element` is, as written: a code span, or the chip Pi makes of one, which has it once unseen. */
function pathIn(element: HTMLElement): string | undefined {
	if (element.localName === "code") return element.textContent ?? "";
	if (!element.matches("[data-mention-copy]")) return undefined;
	return element.querySelector('[data-file-chip="said"]')?.textContent?.replace(/^@/, "");
}
