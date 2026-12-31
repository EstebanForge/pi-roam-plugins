// The Memory pane's piece of the address (`~side/estebanforge.observationalmemory.pane/<section>`): the active tab
// (`overview`, `reflections`, or `observations`), so reload and Back preserve the chosen view.

import type { RouteShape } from "@earendil-works/pi-roam/v1/web";

export const MEMORY_SECTIONS = ["overview", "reflections", "observations"] as const;
export type MemorySection = (typeof MEMORY_SECTIONS)[number];

export const MEMORY_START: MemorySection = "overview";

function isSection(segment: string): segment is MemorySection {
	return (MEMORY_SECTIONS as readonly string[]).includes(segment);
}

/** The pane's route shape: one section name, or none for `overview`. */
export const memoryRoute: RouteShape<MemorySection> = {
	parse: (segments) => {
		const [section, ...rest] = segments;
		if (section === undefined) return { value: MEMORY_START, inner: [] };
		if (rest.length > 0 || !isSection(section)) return undefined;
		return { value: section, inner: [] };
	},
	format: (section) => (section === MEMORY_START ? [] : [section]),
};
