import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { createProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { streamClaude } from "./acp/stream.ts";
import { ClaudeModels } from "./contract.ts";
import { rowOf } from "./own.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, ClaudeModels);
	self.contribute(ModelProviderCode, [{ kind: ClaudeModels.name, load }]);
});

async function load(): Promise<Provider> {
	const stream: typeof streamClaude = (model, context, options) => {
		return streamClaude(model, context, {
			...options,
			discovered: rowOf(model),
		});
	};
	return createProvider({
		id: PROVIDER_ID,
		name: "Claude",
		auth: { apiKey: { name: "Claude", resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [API_ID]: { stream, streamSimple: stream } },
	});
}
