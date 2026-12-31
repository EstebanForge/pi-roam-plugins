// What an answer shows to somebody else, who may read the session and no more of its machine, and while the machine is away.
// Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN.
import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, participant, SIGN_IN_STORAGE, withTicks } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { BROWSER_SKIP, PHONE, person } from "@earendil-works/pi-roam/v1/testing";
import { Box } from "../../../test/away/contract.ts";
import { shop } from "./shown-world.ts";

it(
	"asks Pi anew for each who looks, and says when the machine is away",
	{
		skip: BROWSER_SKIP,
		timeout: 60_000,
	},
	async ({ signal }) => {
		const outside = fileURLToPath(new URL("elsewhere.png", import.meta.url));
		await writeFile(
			outside,
			Buffer.from(
				"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
				"base64",
			),
		);
		const w = await shop(
			PHONE,
			() => [`Two pictures.\n\nAfter: \`after.png\`\n\nElsewhere: \`${outside}\``],
			signal,
			["../test/away"],
		);
		const { browser, server } = w;
		const seen = async (want: readonly [string, string]) => {
			const now = `[...document.querySelectorAll("[data-visuals-shown]")].map((one) => one.querySelector('[data-visuals-shot=""]') !== null ? "there" : one.querySelector("[title]")?.textContent ?? "")`;
			await browser.wait(`JSON.stringify(${now}) === ${JSON.stringify(JSON.stringify(want))}`);
		};
		try {
			await w.show();
			await w.say("Show me");
			await seen(["there", "there"]);

			const guest = await person(server, { name: "Ben", in: [w.session], role: participant }, context);
			const signIn = async ({ person, name }: { person: typeof guest.person; name: string }) => {
				const issued = await server.host.root(
					async (ctx) =>
						(await ctx.get(SignIns, {})).issue(
							{ person, name, provider: "test", subject: person, label: "browser test", kind: "browser" },
							ctx,
						),
					context,
				);
				await browser.evaluate(
					`localStorage.setItem(${JSON.stringify(SIGN_IN_STORAGE)}, ${JSON.stringify(issued.token)})`,
				);
				await w.show();
			};
			await signIn(guest);
			await seen(["there", "Elsewhere · Not yours to open"]);
			await w.shot("guest");

			// The session works on another machine from here on, which goes away and comes back.
			await signIn(w.opened.as);
			const box = await server.host.root(async (ctx) => {
				const made = { workspace: w.session, name: "Box", input: { folder: w.folder }, by: w.by };
				const { thing } = await makeThing(await ctx.get(Things, {}), Box, made, ctx);
				const agent = withTicks(await w.agent(ctx), "configure");
				await agent?.moveLocation({ location: { machine: thing as never, folder: w.folder } }, ctx);
				return thing;
			}, context);
			await seen(["there", "there"]);
			await writeFile(join(w.folder, "away"), "");
			await server.host.root((ctx) => reconnectMachine(box as never, ctx), context);
			await browser.reload();
			await seen(["After · Its machine can't be reached", "Elsewhere · Its machine can't be reached"]);
			await w.shot("away");
			await rm(join(w.folder, "away"));
			await browser.reload();
			await seen(["there", "there"]);
			assert.deepEqual(browser.errors, []);
		} catch (error) {
			await w.shot("failed");
			console.log(
				browser.errors,
				server.errors,
				await browser.evaluate(
					`[...document.querySelectorAll("[data-visuals-shown]")].map((one) => one.outerHTML)`,
				),
			);
			throw error;
		} finally {
			await w.close();
			await rm(outside, { force: true });
		}
	},
);
