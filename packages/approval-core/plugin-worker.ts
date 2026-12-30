// The worker side of an approval plugin: the plugin's tools, its approval gate and prompt section installed in every
// conversation of the session.

import { contribute, defineFacet, type FacetHost, type PiRoamPrincipal, type Plugin } from "@earendil-works/pi-roam/v1";
import { defineExtension, type HookRegistration, section, type ToolRegistration } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";

type HarnessRef = { readonly value: OpenHarness | undefined };

/** What a plugin supplies to the approval worker facet. */
export interface ApprovalWorkerOptions<P extends string> {
	readonly plugin: Plugin<P>;
	/** The prompt section key (the plugin's short name). */
	readonly section: string;
	readonly guidance: string;
	/** The plugin's tools, built from the session harness (its working folder). */
	readonly tools: (harness: HarnessRef) => ToolRegistration[];
	/** The plugin's approval gate hook, built from the session harness. */
	readonly gate: (harness: HarnessRef) => HookRegistration;
	/** Extra hooks that run before the approval gate (git-me's shell commit deny hook). */
	readonly extraHooks?: (harness: HarnessRef) => readonly HookRegistration[];
}

/** The worker facet of an approval plugin: one extension installed in every conversation while the plugin is on. */
export function defineApprovalWorkerFacet<P extends string>(options: ApprovalWorkerOptions<P>) {
	return defineFacet((host: FacetHost<PiRoamPrincipal>) => {
		contribute(host, options.plugin.id("agent"), (part) => {
			const harness = part.registry(SessionHarness);
			const hooks = [...(options.extraHooks?.(harness) ?? []), options.gate(harness)];
			part.contribute(HarnessPlugins, [
				defineExtension({
					name: options.plugin.id("agent"),
					tools: options.tools(harness),
					hooks,
					sections: [section(options.section, () => options.guidance)],
				}),
			]);
		});
	});
}
