// The highlighter's mark over the words of the latest answer that matter most. Drawn over them in the answer's own
// element, so it scrolls with them; what the transcript rendered stays as it is.
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeOf } from "./find.ts";
import styles from "./pills.module.css";
import { strokeOf } from "./stroke.ts";

/** A line of the marked words, in the answer's own coordinates. */
type Line = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
type Drawn = { readonly answer: HTMLElement; readonly lines: readonly Line[] };

/** Marks `words` in the last answer of `conversation`, in the session's view this stands in. */
export function KeyMark({ conversation, words }: { readonly conversation: ConversationKey; readonly words: string }) {
	const here = useRef<HTMLSpanElement>(null);
	const [drawn, setDrawn] = useState<Drawn>();
	useEffect(() => {
		const view = here.current?.closest("[data-transcript-session]") ?? document;
		const transcript = view.querySelector(`[data-transcript="${CSS.escape(conversation)}"]`);
		if (transcript === null) return;
		let frame = 0;
		let watched: HTMLElement | undefined;
		const measure = () => {
			frame = 0;
			const answer = [...transcript.querySelectorAll<HTMLElement>('[data-transcript-answer="final"]')].at(-1);
			if (answer !== watched) {
				sizes.disconnect();
				if (answer !== undefined) sizes.observe(answer);
				watched = answer;
			}
			const lines = answer === undefined ? [] : linesOf(answer, words);
			setDrawn((before) => {
				if (answer === undefined || lines.length === 0) return undefined;
				const same = before?.answer === answer && JSON.stringify(before.lines) === JSON.stringify(lines);
				return same ? before : { answer, lines };
			});
		};
		const soon = () => {
			frame ||= requestAnimationFrame(measure);
		};
		// The answer's row can be drawn after the replies are known, and its words move as it is resized.
		const sizes = new ResizeObserver(soon);
		const rows = new MutationObserver(soon);
		rows.observe(transcript, { childList: true, characterData: true, subtree: true });
		soon();
		return () => {
			cancelAnimationFrame(frame);
			sizes.disconnect();
			rows.disconnect();
		};
	}, [conversation, words]);
	return (
		<>
			<span hidden ref={here} />
			{drawn === undefined
				? null
				: createPortal(
						<div aria-hidden="true" className={styles.mark} data-replies-mark="">
							{drawn.lines.map((line, at) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: a line is its place in the words.
								<Stroke at={at} key={at} line={line} />
							))}
						</div>,
						drawn.answer,
					)}
		</>
	);
}

/** One sweep of a marker over `line`, the words' line `at`. */
function Stroke({ line, at }: { readonly line: Line; readonly at: number }) {
	const id = useId();
	const { width, height } = line;
	const { shape, dry, bristles } = strokeOf(width, height, at);
	const url = (name: string) => `url(#${id}${name})`;
	return (
		<svg
			aria-hidden="true"
			className={styles.stroke}
			height={height}
			style={{ left: line.x, top: line.y, animationDelay: `${at * 220}ms` }}
			width={width}
		>
			<defs>
				<linearGradient id={`${id}bands`} x1="0" x2="0" y1="0" y2="1">
					<stop className={styles.ink} offset="0" />
					<stop className={styles.thin} offset="0.28" />
					<stop className={styles.ink} offset="0.42" />
					<stop className={styles.ink} offset="0.8" />
					<stop className={styles.thin} offset="0.9" />
					<stop className={styles.ink} offset="1" />
				</linearGradient>
				<linearGradient gradientUnits="userSpaceOnUse" id={`${id}start`} x1="-3.5" x2="8" y1="0" y2="0">
					<stop className={styles.pooled} offset="0" />
					<stop className={styles.pooled} offset="1" stopOpacity="0" />
				</linearGradient>
				<linearGradient
					gradientUnits="userSpaceOnUse"
					id={`${id}end`}
					x1={width - 5}
					x2={width + 3.5}
					y1="0"
					y2="0"
				>
					<stop className={styles.pooled} offset="0" stopOpacity="0" />
					<stop className={styles.pooled} offset="1" />
				</linearGradient>
			</defs>
			{bristles.map((d) => (
				<path className={styles.bristle} d={d} key={d} />
			))}
			<path d={shape} fill={url("bands")} />
			<path d={shape} fill={url("start")} fillOpacity="0.8" />
			<path d={shape} fill={url("end")} fillOpacity="0.8" />
			<path className={styles.edge} d={shape} />
			{dry.map((d) => (
				<path className={styles.dry} d={d} key={d} />
			))}
		</svg>
	);
}

/** The lines `words` take in `answer` as laid out now; none where it doesn't show them. */
function linesOf(answer: HTMLElement, words: string): Line[] {
	const body = answer.querySelector("[data-transcript-markdown]");
	if (body === null) return [];
	const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
	const nodes: { readonly node: Node; readonly from: number; readonly to: number }[] = [];
	let shown = "";
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (node.parentElement?.closest("button, pre, style")) continue;
		const from = shown.length;
		shown += node.nodeValue ?? "";
		nodes.push({ node, from, to: shown.length });
	}
	const place = placeOf(shown, words);
	if (place === undefined) return [];
	const origin = answer.getBoundingClientRect();
	const lines: { left: number; right: number; top: number; bottom: number }[] = [];
	for (const { node, from, to } of nodes) {
		if (to <= place.start || from >= place.end) continue;
		// Each text on its own: a range over several also gives the boxes of the blocks it holds.
		const range = document.createRange();
		range.setStart(node, Math.max(place.start, from) - from);
		range.setEnd(node, Math.min(place.end, to) - from);
		for (const { left, right, top, bottom } of range.getClientRects()) {
			if (right - left < 1) continue;
			const line = lines.at(-1);
			const middle = (top + bottom) / 2;
			// Bold words and code stand in the same line as those before them.
			if (line !== undefined && middle > line.top && middle < line.bottom) {
				line.left = Math.min(line.left, left);
				line.right = Math.max(line.right, right);
				line.top = Math.min(line.top, top);
				line.bottom = Math.max(line.bottom, bottom);
			} else lines.push({ left, right, top, bottom });
		}
	}
	// Nearly as high as the line, so the strokes of two lines come close and never meet.
	const pitch = Number.parseFloat(getComputedStyle(body.querySelector("p, li") ?? body).lineHeight);
	return lines.map(({ left, right, top, bottom }) => {
		const height = Math.round(Math.max(bottom - top, pitch * 0.88 || 0));
		return {
			x: Math.round(left - origin.left),
			y: Math.round((top + bottom - height) / 2 - origin.top),
			width: Math.round(right - left),
			height,
		};
	});
}
