// What is told, when, and as what: nothing here reaches anything, so each rule is tested on its own.

/** `needs`: a question, a decision or an approval; `failed`: it stopped and can't go on by itself; `done`: an answer. */
export type Kind = "needs" | "failed" | "done";

/** Something that asks for the person now. `place`: the session it is in, else the request itself. */
export type Found = {
	readonly key: string;
	readonly place: string;
	readonly from: "answer" | "failure" | "request" | "asks";
	/** When it came: the same thing again is another one. */
	readonly stamp: number;
};

/** What was found, once it is known what it says. */
export type Due = Found & {
	readonly kind: Kind;
	readonly title: string;
	readonly line: string;
	/** The address of its place in Pi. */
	readonly go: string;
};

/** What is known of something found before. `kind: "none"`: nothing was told of it, and nothing will be. */
export type Told = {
	readonly key: string;
	readonly place: string;
	readonly stamp: number;
	readonly kind: Kind | "none";
	readonly title: string;
	readonly go: string;
	/** The notification it is in, and whether that one may still be on a phone. */
	readonly tag: string;
	readonly out: boolean;
	/** When it was told (epoch ms). */
	readonly at: number;
};

/** One notification. `tag`: the one of the same tag before it is replaced. */
export type Note = {
	readonly tag: string;
	readonly kind: Kind;
	readonly title: string;
	readonly line: string;
	readonly go: string;
};

/** How long something waits for others that come with it, and for the person to see it on their own. */
export const GATHER = 5_000;
/** What was told this lately goes into one notification with what comes now. */
export const TOGETHER = 3 * 60_000;

type Known = ReadonlyMap<string, Told>;

/** What nobody was told of yet. */
export const freshOf = (found: readonly Found[], told: Known): Found[] =>
	found.filter(({ key, stamp }) => told.get(key)?.stamp !== stamp);

/** `one` as something to stay silent about for good. */
export const passedOver = ({ key, place, stamp }: Found, now: number): Told => ({
	key,
	place,
	stamp,
	kind: "none",
	title: "",
	go: "",
	tag: "",
	out: false,
	at: now,
});

/** Those told that the person has seen meanwhile, here or on another device: gone, or in front of them now. */
export function seenOf(found: readonly Found[], told: Known, front: ReadonlySet<string>): Told[] {
	const open = new Map(found.map(({ key, stamp }) => [key, stamp]));
	return [...told.values()]
		.filter(({ key, stamp, place, out }) => out && (open.get(key) !== stamp || front.has(place)))
		.map((one) => ({ ...one, out: false }));
}

/** The strongest of each place: a session that asks and has answered says it once, as asking. */
function onePerPlace(due: readonly Due[]): Map<string, Due> {
	const strength = { needs: 2, failed: 1, done: 0 };
	const best = new Map<string, Due>();
	for (const one of due) {
		const before = best.get(one.place);
		if (before === undefined || strength[one.kind] > strength[before.kind]) best.set(one.place, one);
	}
	return best;
}

const sideOf = (kind: Told["kind"]) => (kind === "done" ? "done" : "needs");

/**
 * What to show for what is due, and what is then known of it. What needs the person and what is done never share a
 * notification: a question isn't to be found among what is finished.
 */
export function shown(
	due: readonly Due[],
	told: Known,
	now: number,
	words: { readonly several: (side: "needs" | "done", count: number) => string },
): { readonly notes: Note[]; readonly rows: Told[] } {
	const notes: Note[] = [];
	const rows: Told[] = [];
	const best = onePerPlace(due);
	const asking = new Set(
		[...told.values()].filter(({ out, kind }) => out && kind !== "done").map(({ place }) => place),
	);
	for (const one of due) {
		// It is told already that this place needs them, or tells of it now by something stronger.
		if (best.get(one.place) !== one || (one.kind === "done" && asking.has(one.place)))
			rows.push(passedOver(one, now));
	}
	const telling = [...best.values()].filter(({ kind, place }) => kind !== "done" || !asking.has(place));
	for (const side of ["needs", "done"] as const) {
		const these = telling.filter(({ kind }) => sideOf(kind) === side);
		const [only] = these;
		if (only === undefined) continue;
		const places = new Set(these.map(({ place }) => place));
		const lately = [...told.values()].filter(
			({ out, kind, at, place }) => out && sideOf(kind) === side && now - at < TOGETHER && !places.has(place),
		);
		const others = [...new Map(lately.map((row) => [row.place, row])).values()];
		const count = these.length + others.length;
		const tag = count === 1 ? only.place : side;
		for (const { from: _from, line: _line, ...one } of these) rows.push({ ...one, tag, out: true, at: now });
		if (count === 1) {
			notes.push({ tag, kind: only.kind, title: only.title, line: only.line, go: only.go });
			continue;
		}
		rows.push(...lately.map((row) => ({ ...row, tag })));
		const names = [...these, ...others.sort((a, b) => b.at - a.at)].map(({ title }) => title);
		notes.push({ tag, kind: side, title: words.several(side, count), line: names.join(", "), go: "/" });
	}
	return { notes, rows };
}

/** The notifications that may be on a phone now. */
export const outOf = (told: Known): string[] => [
	...new Set([...told.values()].filter(({ out }) => out).map(({ tag }) => tag)),
];

/** `told` with `rows` in it. */
export const withRows = (told: Known, rows: readonly Told[]): Map<string, Told> =>
	new Map([...told, ...rows.map((row) => [row.key, row] as const)]);

export type Quiet = { readonly on: boolean; readonly from: string; readonly to: string };

const DAY = 24 * 60;
const minutesOf = (time: string): number => {
	const [hours, minutes] = time.split(":").map(Number);
	return (hours as number) * 60 + (minutes as number);
};

/** How long the quiet hours go on from `now` where the person is (ms); 0 outside them. */
export function quietFor({ on, from, to }: Quiet, zone: string, now: number): number {
	if (!on) return 0;
	const at = new Date(now);
	let clock: string;
	try {
		clock = at.toLocaleTimeString("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
	} catch {
		clock = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
	}
	const [start, end, here] = [minutesOf(from), minutesOf(to), minutesOf(clock)];
	const lasts = (end - start + DAY) % DAY;
	const into = (here - start + DAY) % DAY;
	return into < lasts ? (lasts - into) * 60_000 - (now % 60_000) : 0;
}

/** What came longer ago is no news. */
const STALE = 24 * 60 * 60_000;

/** The rows nothing asks for any more, kept a while so that nothing is told twice. */
export const forgotten = (found: readonly Found[], told: Known, now: number): string[] => {
	const open = new Set(found.map(({ key }) => key));
	return [...told.values()]
		.filter(({ key, at, out }) => !out && !open.has(key) && now - at > 2 * STALE)
		.map(({ key }) => key);
};
