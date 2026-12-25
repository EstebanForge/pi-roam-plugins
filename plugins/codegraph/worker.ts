// The CodeGraph plugin on a session's worker: a part of the `CodeGraph settings` thing. The nearest held thing's
// autoIndex setting decides whether a missing index is created; an existing index is always kept fresh. The part gives
// the nine tools, the startup gate hook and the guidance section. With no thing held the defaults apply.

import { contribute, defineFacet, withTicks } from "@earendil-works/pi-roam/v1";
import { section } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DEFAULTS } from "./config.ts";
import { CodeGraphSettingsKind } from "./contract.ts";
import { codegraphHooks } from "./hooks.ts";
import { codegraphPlugin } from "./plugin.ts";
import { codegraphTools, GUIDANCE } from "./tools.ts";

export default defineFacet((host) => {
	// A host-lifetime object: the SessionHarness registry is read from it (the session's working folder).
	contribute(host, codegraphPlugin.id("agent"), (part) => {
		const harness = part.registry(SessionHarness);
		thingHarness(part as never, CodeGraphSettingsKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			const settings = read === undefined ? DEFAULTS : { autoIndex: read.autoIndex.value };
			return {
				tools: codegraphTools(harness),
				hooks: codegraphHooks(settings, harness),
				prompt: [section("codegraph", () => GUIDANCE)],
				again: read === undefined ? undefined : againWhen([read.autoIndex], (value) => value),
			};
		});
	});
});
