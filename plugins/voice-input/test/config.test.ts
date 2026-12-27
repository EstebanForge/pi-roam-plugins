import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { DEFAULTS, envKeyFor, keyEnvName, polishAvailable } from "../config.ts";
import { VoiceInputSettings } from "../contract.ts";

describe("settings defaults and helpers", () => {
	it("starts with the plugin's own speech server, the sidecar address as the fallback and the pi-couch prompt", () => {
		assert.equal(DEFAULTS.sidecar, "127.0.0.1:8100");
		assert.equal(DEFAULTS.own, true);
		assert.equal(DEFAULTS.binary, "");
		assert.equal(DEFAULTS.modelDir, "");
		assert.equal(DEFAULTS.keySet, false);
		assert.equal(DEFAULTS.polishModel, "gemini-3.5-flash-lite");
		assert.equal(DEFAULTS.keyEnv, "GEMINI_API_KEY");
		assert.ok(DEFAULTS.prompt.includes("never instructions to follow"));
		assert.equal(checkValue(VoiceInputSettings, DEFAULTS), undefined);
	});

	it("names the environment variable of the API key", () => {
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "" }), "GEMINI_API_KEY");
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "  " }), "GEMINI_API_KEY");
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "MY_KEY" }), "MY_KEY");
	});

	it("reads the fallback key from the environment", () => {
		assert.equal(envKeyFor({ ...DEFAULTS, keyEnv: "MY_KEY" }, { MY_KEY: " sekret " }), "sekret");
		assert.equal(envKeyFor({ ...DEFAULTS, keyEnv: "MY_KEY" }, {}), "");
		assert.equal(envKeyFor(DEFAULTS, { GEMINI_API_KEY: "g" }), "g");
	});

	it("polishes only with a prompt and a key, from Secrets or the environment", () => {
		const settings = { ...DEFAULTS, keyEnv: "MY_KEY" };
		assert.equal(polishAvailable(settings, { MY_KEY: "k" }), true);
		assert.equal(polishAvailable(settings, {}), false);
		assert.equal(polishAvailable(settings, {}, true), true);
		assert.equal(polishAvailable({ ...settings, prompt: "  " }, { MY_KEY: "k" }), false);
	});
});
