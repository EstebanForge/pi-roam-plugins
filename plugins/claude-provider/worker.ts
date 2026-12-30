import { defineAcpProviderWorker } from "@estebanforge/pi-roam-acp-core/provider-worker";
import { claudeAdapter } from "./acp/adapter.ts";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { ClaudeModels } from "./contract.ts";

export default defineAcpProviderWorker({
	modelsKind: ClaudeModels,
	adapter: claudeAdapter,
	providerId: PROVIDER_ID,
	providerName: "Claude",
	apiId: API_ID,
});
