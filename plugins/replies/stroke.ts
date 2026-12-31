// The shape of one sweep of a highlighter over a line of words, as SVG paths. Pure: the same line always gets the same
// stroke, so it stays still as the page draws it again.

/** A sweep's outline, where the drying marker left the page bare, and the bristles that ran on past its end. */
export type Stroke = { readonly shape: string; readonly dry: readonly string[]; readonly bristles: readonly string[] };

/** About how far apart an edge of a stroke bends. */
const BEND = 70;

/** The sweep over a line `w` wide and `h` high, the words' line `at`: it leans as a slanted tip does. */
export function strokeOf(w: number, h: number, at: number): Stroke {
	const random = randomOf(w * 31 + at * 977 + 7);
	/** Between `from` and `to`. */
	const some = (from: number, to: number) => from + random() * (to - from);
	const n = (value: number) => Math.round(value * 100) / 100;
	const topLeft = { x: some(-1, 0.6), y: some(0, 0.6) };
	const topRight = { x: w + some(3, 3.8), y: some(-0.4, 0.3) };
	const bottomRight = { x: w + some(-0.8, 0.8), y: h + some(-0.5, 0.2) };
	const bottomLeft = { x: some(-3.4, -2.8), y: h + some(-0.2, 0.5) };
	const shape = [
		`M${n(topLeft.x)} ${n(topLeft.y)}`,
		edge(topLeft, topRight),
		// The tip is round: both ends bow the way the marker went.
		`Q${n(w + 4.6)} ${n(h * 0.5)} ${n(bottomRight.x)} ${n(bottomRight.y)}`,
		edge(bottomRight, bottomLeft),
		`Q${n(-3.9)} ${n(h * 0.42)} ${n(topLeft.x)} ${n(topLeft.y)}`,
		"Z",
	].join("");

	// The marker runs dry towards its end: a few thin gaps there, spread over the height.
	const reach = Math.min(32, w * 0.35);
	const dry = [0.1, 0.32, 0.52, 0.84].map((part) => {
		const y = n(h * (part + some(-0.05, 0.05)));
		return `M${n(w - some(0.2, 1) * reach)} ${y}L${n(w + 2)} ${n(y + some(-0.2, 0.3))}`;
	});
	const bristles = [some(0.56, 0.66), some(0.8, 0.88)].map((part, index) => {
		const y = n(h * part);
		return `M${n(w - 4)} ${y}H${n(w + (index === 0 ? some(4, 6.5) : some(2.5, 5.5)))}`;
	});
	return { shape, dry, bristles };

	/** A long edge from one corner to another, nearly straight: a hand's slow wave. */
	function edge(from: Point, to: Point): string {
		const bends = Math.max(1, Math.round(Math.abs(to.x - from.x) / BEND));
		const points = Array.from({ length: bends }, (_, index) => {
			const part = (index + 0.5) / bends;
			const way = index % 2 === 0 ? -1 : 1;
			return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part + way * some(0.2, 0.9) };
		});
		// Through the middles between the bends, so the wave has no corner.
		return points
			.map((point, index) => {
				const next = points[index + 1];
				const end = next === undefined ? to : { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 };
				return `Q${n(point.x)} ${n(point.y)} ${n(end.x)} ${n(end.y)}`;
			})
			.join("");
	}
}

type Point = { readonly x: number; readonly y: number };

/** Numbers from 0 to 1 that look random and follow from `seed` (mulberry32). */
function randomOf(seed: number): () => number {
	let state = seed | 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
}
