// Paste, an action of Replies' own: what was copied and not yet pasted, while the browser can tell (`clip.ts`). Only the page
// knows that, so no model offers it and no server says it fits: the row puts it first wherever it can be done (`pills.tsx`).
import { createContext, useContext, useSyncExternalStore } from "react";
import * as clip from "./clip.ts";
import type { PillAction } from "./contract.web.ts";
import { PASTE } from "./ids.ts";
import { messages } from "./messages.ts";

/** Puts the cursor into the row's own message box. */
export const Box = createContext<() => void>(() => {});

export const useCopied = () => useSyncExternalStore(clip.subscribe, clip.copied);

/** Elanor's ContentPasteIcon (Material Symbols, Apache-2.0), which Pi's API doesn't give. */
const PasteIcon = () => (
	<svg aria-hidden="true" fill="currentColor" height={20} viewBox="0 -960 960 960" width={20}>
		<path d="M216-144q-29.7 0-50.85-21.15Q144-186.3 144-216v-528q0-29.7 21.15-50.85Q186.3-816 216-816h171q8-31 33.5-51.5T480-888q34 0 59.5 20.5T573-816h171q29.7 0 50.85 21.15Q816-773.7 816-744v528q0 29.7-21.15 50.85Q773.7-144 744-144H216Zm0-72h528v-528h-72v120H288v-120h-72v528Zm263.79-528q15.21 0 25.71-10.29t10.5-25.5q0-15.21-10.29-25.71t-25.5-10.5q-15.21 0-25.71 10.29t-10.5 25.5q0 15.21 10.29 25.71t25.5 10.5Z" />
	</svg>
);

export const PASTES: PillAction = {
	id: PASTE,
	title: messages.message("paste"),
	icon: PasteIcon,
	use: () => {
		const focus = useContext(Box);
		if (!useCopied()) return undefined;
		return {
			run: async () => {
				focus();
				const field = document.activeElement;
				if (field instanceof HTMLElement && field.isContentEditable) await clip.pasteInto(field);
				return undefined;
			},
		};
	},
};
