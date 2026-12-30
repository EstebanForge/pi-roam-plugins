import { defineAcpProviderWorker } from "@estebanforge/pi-roam-acp-core/provider-worker";
import { codexAdapter } from "./acp/adapter.ts";
import { API_ID, PROVIDER_ID } from "./acp/models.ts";
import { CodexModels } from "./contract.ts";

export default defineAcpProviderWorker({
	modelsKind: CodexModels,
	adapter: codexAdapter,
	providerId: PROVIDER_ID,
	providerName: "Codex",
	apiId: API_ID,
});
