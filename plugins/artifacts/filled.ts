// What was filled in, by drawing, in a page slot of Pi's, so for each person on this device: a row scrolled out of sight is
// taken off the page and comes back as it was left, and a form that was sent opens again with what it said.
import { plugin, type StoredSlotValue, slotOf, useHost, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useRef, useState } from "react";
import { artifactsPlugin } from "./plugin.ts";

type State = Record<string, unknown>;
type Kept = { readonly [name: string]: StoredSlotValue };

const isKept = (value: unknown): value is Kept => typeof value === "object" && value !== null && !Array.isArray(value);
const Filled = plugin(artifactsPlugin.name).pageSlot<Kept | null>("filled", {
	initial: null,
	stored: { version: 1, parse: (value) => (value === null || isKept(value) ? value : undefined) },
});
const DATE = "$date";

/** What the drawing `key` was left with, and what keeps it as it is now. `nth`: another one is another start. */
export function useFilled(key: string): {
	readonly start: State | undefined;
	readonly nth: number;
	readonly keep: (state: State) => void;
} {
	const host = useHost();
	const slot = useMemo(() => slotOf(host, Filled, shortOf(key)), [host, key]);
	const [{ start, nth }, setStart] = useState(() => ({ start: read(slot.read()), nth: 0 }));
	const known = useMe()?.kind === "person";
	const touched = useRef(start !== undefined);
	// On a page that doesn't know its person yet, what was kept is there only after the drawing, and nothing is kept over it.
	useEffect(
		() =>
			slot.subscribe(() => {
				if (touched.current || slot.read() === null) return;
				touched.current = true;
				setStart((before) => ({ start: read(slot.read()), nth: before.nth + 1 }));
			}),
		[slot],
	);
	return {
		start,
		nth,
		keep: (state) => {
			if (!known) return;
			touched.current = true;
			slot.set(written(state));
		},
	};
}

/** `state` as JSON, a date told from its words. */
function written(state: State): Kept {
	return JSON.parse(
		JSON.stringify(state, function (this: State, name, value) {
			const own = this[name];
			return own instanceof Date ? { [DATE]: own.getTime() } : value;
		}),
	);
}

function read(value: Kept | null): State | undefined {
	if (value === null) return undefined;
	return JSON.parse(JSON.stringify(value), (_, one) =>
		typeof one === "object" && one !== null && DATE in one ? new Date(one[DATE]) : one,
	);
}

/** A drawing's key, its whole source in it, as a few letters (FNV-1a, twice for its chance of a clash). */
function shortOf(key: string): string {
	let [a, b] = [0x811c9dc5, 0x01000193];
	for (let at = 0; at < key.length; at++) {
		const unit = key.charCodeAt(at);
		a = Math.imul(a ^ unit, 0x01000193);
		b = Math.imul(b ^ unit, 0x5bd1e995);
	}
	return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
