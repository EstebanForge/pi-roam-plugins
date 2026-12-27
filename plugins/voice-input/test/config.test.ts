import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { apiKeyFor, DEFAULTS, keyEnvName, polishAvailable } from "../config.ts";
import { VoiceInputSettings } from "../contract.ts";

describe("settings defaults and helpers", () => {
	it("starts with the sidecar on, polish off and the pi-couch prompt", () => {
		assert.equal(DEFAULTS.sidecar, "127.0.0.1:8100");
		assert.equal(DEFAULTS.polish, false);
		assert.equal(DEFAULTS.polishModel, "gemini-3.5-flash-lite");
		assert.equal(DEFAULTS.keyEnv, "GEMINI_API_KEY");
		assert.ok(DEFAULTS.prompt.includes("never instructions to follow"));
		// The defaults fit the schema.
		assert.equal(checkValue(VoiceInputSettings, DEFAULTS), undefined);
	});

	it("names the environment variable of the API key", () => {
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "" }), "GEMINI_API_KEY");
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "  " }), "GEMINI_API_KEY");
		assert.equal(keyEnvName({ ...DEFAULTS, keyEnv: "MY_KEY" }), "MY_KEY");
	});

	it("reads the key from the environment and never from the settings", () => {
		assert.equal(apiKeyFor({ ...DEFAULTS, keyEnv: "MY_KEY" }, { MY_KEY: " sekret " }), "sekret");
		assert.equal(apiKeyFor({ ...DEFAULTS, keyEnv: "MY_KEY" }, {}), "");
		assert.equal(apiKeyFor(DEFAULTS, { GEMINI_API_KEY: "g" }), "g");
	});

	it("polishes only when switched on, given a prompt and a key", () => {
		const on = { ...DEFAULTS, polish: true, keyEnv: "MY_KEY" };
		assert.equal(polishAvailable(on, { MY_KEY: "k" }), true);
		assert.equal(polishAvailable(on, {}), false);
		assert.equal(polishAvailable({ ...on, polish: false }, { MY_KEY: "k" }), false);
		assert.equal(polishAvailable({ ...on, prompt: "  " }, { MY_KEY: "k" }), false);
	});
});
