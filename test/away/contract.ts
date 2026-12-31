// A machine of the tests' own, which is this one by another name and can be away.
import { editor, obj, plugin, str } from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";

export const awayPlugin = plugin("test.away");
export const Box = awayPlugin.thing("box", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {},
	methods: {},
	ticks: {},
	/** The folder that says whether it is away. */
	input: obj({ folder: str() }),
});
