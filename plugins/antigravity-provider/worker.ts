import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { createProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { streamAntigravity } from "./acp/stream.ts";
import { AntigravityModels } from "./contract.ts";
import { rowOf } from "./own.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, AntigravityModels);
	self.contribute(ModelProviderCode, [{ kind: AntigravityModels.name, load }]);
});

async function load(): Promise<Provider> {
	const stream: typeof streamAntigravity = (model, context, options) => {
		return streamAntigravity(model, context, {
			...options,
			discovered: rowOf(model),
		});
	};
	return createProvider({
		id: PROVIDER_ID,
		name: "Antigravity",
		auth: { apiKey: { name: "Antigravity", resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [API_ID]: { stream, streamSimple: stream } },
	});
}
