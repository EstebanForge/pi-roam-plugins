import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import { createProvider } from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { createAcpProvider } from "@estebanforge/pi-roam-acp-core";
import { codexAdapter } from "./acp/adapter.ts";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { CodexModels } from "./contract.ts";
import { rowOf } from "./own.ts";

export default defineFacet((_host, self) => {
	thingHarness(self, CodexModels);
	self.contribute(ModelProviderCode, [{ kind: CodexModels.name, load }]);
});

async function load(): Promise<Provider> {
	const provider = createAcpProvider(codexAdapter);
	const stream: typeof provider.stream = (model, context, options) => {
		return provider.stream(model, context, {
			...options,
			discovered: rowOf(model),
		});
	};
	return createProvider({
		id: PROVIDER_ID,
		name: "Codex",
		auth: { apiKey: { name: "Codex", resolve: async () => ({ auth: {} }) } },
		models: [],
		api: { [API_ID]: { stream, streamSimple: stream } },
	});
}
