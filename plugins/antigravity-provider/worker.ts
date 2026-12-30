import { defineAcpProviderWorker } from "@estebanforge/pi-roam-acp-core/provider-worker";
import { agyAdapter } from "./acp/adapter.ts";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { AntigravityModels } from "./contract.ts";

export default defineAcpProviderWorker({
	modelsKind: AntigravityModels,
	adapter: agyAdapter,
	providerId: PROVIDER_ID,
	providerName: "Antigravity",
	apiId: API_ID,
});
