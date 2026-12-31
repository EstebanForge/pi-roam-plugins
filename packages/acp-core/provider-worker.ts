// The shared model-provider worker wiring (worker side only): the worker loads the plugin's adapter as a pi-ai
// provider.

import { type Api, contribute, defineFacet, type Model, type ThingKind } from "@earendil-works/pi-roam/v1";
import { createProvider, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import type { AcpAdapter } from "./adapter.ts";
import { discoveredRow } from "./provider-row.ts";
import { createAcpProvider } from "./stream.ts";

/** The shared provider worker wiring: the worker loads the plugin's adapter as a pi-ai provider. */
export interface AcpProviderWorkerOptions<D> {
	readonly modelsKind: ThingKind;
	readonly adapter: AcpAdapter<D>;
	readonly providerId: string;
	readonly providerName: string;
	readonly apiId: Api;
	/** Reads the discovered row attached to a model; defaults to `discoveredRow`. */
	readonly rowOf?: (model: Model<Api>) => D | undefined;
}

/** The ACP provider plugin's worker facet: one provider loaded from the plugin's adapter. */
export function defineAcpProviderWorker<D>(options: AcpProviderWorkerOptions<D>) {
	return defineFacet((host, self) => {
		thingHarness(self, options.modelsKind);
		// In a contribution, where the session's worker runtime is at hand: its private directory remembers ACP sessions
		// between turns, so a restarted worker can resume them.
		contribute(host, `${options.modelsKind.name}.provider`, (part) => {
			const runtime = part.registry(WorkerRuntime);
			const load = async () => {
				const provider = createAcpProvider(options.adapter);
				const rowOf = options.rowOf ?? discoveredRow;
				const stream: typeof provider.stream = (model, context, streamOptions) =>
					provider.stream(model, context, {
						...streamOptions,
						discovered: rowOf(model),
						stateDir: streamOptions?.stateDir ?? runtime.value.dir,
					});
				return createProvider({
					id: options.providerId,
					name: options.providerName,
					auth: { apiKey: { name: options.providerName, resolve: async () => ({ auth: {} }) } },
					models: [],
					api: { [options.apiId]: { stream, streamSimple: stream } },
				});
			};
			part.contribute(ModelProviderCode, [{ kind: options.modelsKind.name, load }]);
		});
	});
}
