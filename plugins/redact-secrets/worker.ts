import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { makeRedactor, redactionHooks } from "./hooks.ts";
import { redactSecretsPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	// Always installed: every conversation's tool output and user messages pass the redaction layers.
	const redactor = makeRedactor();
	self.contribute(HarnessPlugins, [
		defineExtension({ name: redactSecretsPlugin.id("agent"), hooks: redactionHooks(redactor) }),
	]);
});
