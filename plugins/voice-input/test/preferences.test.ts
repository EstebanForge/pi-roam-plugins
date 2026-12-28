import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { owner, testServer } from "@earendil-works/pi-roam/v1/testing";
import { PausePreference, PolishPreference, PolishWhenPreference, PromptPreference } from "../contract.ts";
import { DEFAULT_POLISH_PROMPT } from "../lib/prompt.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let server: Awaited<ReturnType<typeof testServer>> | undefined;
afterEach(async () => {
	await server?.close(context);
	server = undefined;
});

describe("the voice input preferences", () => {
	it("are declared, so the person can save them", async () => {
		server = await testServer({ plugins: [ROOT] }, context);
		const me = await owner(server, context);
		const asMe = <T>(fn: (ctx: Parameters<Parameters<typeof server.host.root>[0]>[0]) => Promise<T>) =>
			server!.host.root(fn, context, { principal: me });
		await asMe(async (ctx) => {
			const polish = await ctx.get(MyPreferences, { key: PolishPreference.name }, ctx);
			assert.equal(readPreferenceValue(PolishPreference, polish.current.value), false);
			await polish.set({ version: PolishPreference.version, value: true }, ctx);
			assert.equal(readPreferenceValue(PolishPreference, polish.current.value), true);
			const pause = await ctx.get(MyPreferences, { key: PausePreference.name }, ctx);
			assert.equal(readPreferenceValue(PausePreference, pause.current.value), 0.8);
			await pause.set({ version: PausePreference.version, value: 1.2 }, ctx);
			assert.equal(readPreferenceValue(PausePreference, pause.current.value), 1.2);
			const prompt = await ctx.get(MyPreferences, { key: PromptPreference.name }, ctx);
			assert.equal(readPreferenceValue(PromptPreference, prompt.current.value), DEFAULT_POLISH_PROMPT);
			await prompt.set({ version: PromptPreference.version, value: "Clean it." }, ctx);
			assert.equal(readPreferenceValue(PromptPreference, prompt.current.value), "Clean it.");
			const when = await ctx.get(MyPreferences, { key: PolishWhenPreference.name }, ctx);
			assert.equal(readPreferenceValue(PolishWhenPreference, when.current.value), "end");
			await when.set({ version: PolishWhenPreference.version, value: "utterance" }, ctx);
			assert.equal(readPreferenceValue(PolishWhenPreference, when.current.value), "utterance");
		});
	});
});
