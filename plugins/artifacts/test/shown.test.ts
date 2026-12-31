// Pictures and films in an answer, as the person meets them, on a desktop and a phone. Skipped without
// PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN; VISUALS_SHOTS=<folder> keeps screenshots, VISUALS_BESIDE=<name> has siblings on.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { BROWSER_SKIP, DESKTOP, PHONE, type Viewport } from "@earendil-works/pi-roam/v1/testing";
import { pause, shop } from "./shown-world.ts";

const FILMS = await promisify(execFile)("ffmpeg", ["-version"]).then(
	() => true,
	() => false,
);
const LONG = Array.from(
	{ length: 14 },
	(_, nth) => `Paragraph ${nth + 1}. The cart keeps what is in it, also after a reload, and the total follows.`,
).join("\n\n");
const ANSWERS = (folder: string) => [
	`Apple Pay is in the cart: two taps, and no card number to type.\n\nBefore: \`${folder}/before.png\`\nAfter: \`after.png\`\n\nThe card form is still there for everyone else.`,
	`${LONG}\n\nThe office on a desktop: \`office.png\`\n\n${LONG}`,
	`The sheet comes up like this.\n\nPaying, in two taps: \`pay.mp4\``,
	`Some can't be shown.\n\nThe old cart: \`${folder}/gone.png\`\n\nThe poster: \`huge.png\`\n\nThe logo: \`broken.png\`\n\nBefore: \`before.png\`\nLater: \`later.png\`\n\nI also changed \`office.png\` and \`src/cart.ts\`.\n\n- One of a list: \`after.png\`\n\nNot this: \`.secret.png\`\n\nNor this: \`https://example.com/a.png\``,
];
const places = `[...document.querySelectorAll("[data-visuals-shown]")]`;
const shown = (nth: number) => `${places}[${nth}]`;
const loaded = (nth: number, count: number) =>
	`${shown(nth)}?.querySelectorAll('[data-visuals-shot=""]').length === ${count}`;
const VIEWER = "[data-visuals-shown-viewer]";
const there = (selector: string) => `(document.querySelector(${JSON.stringify(selector)}) !== null)`;
const press = (nth: number, which = 0) => `${shown(nth)}.querySelectorAll("[data-visuals-shot]")[${which}].click()`;

describe("pictures in an answer", { concurrency: 2 }, () => {
	for (const [where, viewport] of [
		["desktop", DESKTOP],
		["phone", PHONE],
	] as const satisfies readonly (readonly [string, Viewport])[])
		it(
			`stand in its words on a ${where}`,
			{
				skip: BROWSER_SKIP || (!FILMS && "no ffmpeg to film with"),
				timeout: 90_000,
			},
			async ({ signal }) => {
				const w = await shop(viewport, ANSWERS, signal);
				const { browser, server } = w;
				try {
					await w.show();
					await browser.wait(there("[data-coding-session] [data-message]"));
					assert.deepEqual(server.errors, [], "the plugin is built");

					// Before and after, side by side and equally high, their words under them, and no path.
					// Where the words under them stand, whenever that changes.
					await browser.evaluate(`(() => {
						window.tops = [];
						const look = () => {
							const all = [...document.querySelectorAll("[data-transcript-markdown] p")];
							const last = all.find((one) => one.textContent.startsWith("The card"));
							const top = last === undefined ? undefined : Math.round(last.getBoundingClientRect().top - all[0].getBoundingClientRect().top);
							if (top !== undefined && window.tops.at(-1) !== top) window.tops.push(top);
							requestAnimationFrame(look);
						};
						look();
					})()`);
					await w.say("Add Apple Pay");
					await browser.wait(loaded(0, 2));
					await browser.wait(`${shown(0)}.dataset.visualsShown === "there"`);
					type Box = { x: number; right: number; top: number; height: number }[];
					const boxes = await browser.evaluate<Box>(
						`[...${shown(0)}.querySelectorAll("[data-visuals-shot]")].map((one) => { const { x, right, top, height } = one.getBoundingClientRect(); return { x, right, top, height }; })`,
					);
					assert.equal(
						new Set(boxes.map(({ top, height }) => `${Math.round(top)} ${Math.round(height)}`)).size,
						1,
					);
					for (const { x, right, height } of boxes) {
						assert.ok(height > 150 && height <= viewport.height * 0.36, `${height} high`);
						assert.ok(x >= 0 && right <= viewport.width);
					}
					assert.equal((await browser.evaluate<number[]>("window.tops")).length, 1, "nothing jumped");
					await w.shot("pair");

					// Large at a press, the next by a swipe or an arrow, and Back closes it.
					await browser.evaluate(press(0));
					const said = (word: string) =>
						`document.querySelector(${JSON.stringify(VIEWER)})?.textContent.includes(${JSON.stringify(word)})`;
					await browser.wait(said("Before"));
					await pause(500);
					await w.shot("large");
					if (viewport.phone) await browser.swipe(320, 420, 60, 420);
					else await browser.click(`${VIEWER} [data-direction="next"]`);
					await browser.wait(said("After"));
					await browser.back();
					await browser.wait(`!${there(VIEWER)}`);

					// In a long answer, a wide one: as wide as the words at most.
					await w.say("And the office?");
					await browser.wait(`${places}.length === 2`);
					await browser.evaluate(`${shown(1)}.scrollIntoView({ block: "center" })`);
					await browser.wait(loaded(1, 1));
					await w.shot("wide");

					// A film is still until it is pressed, silent in its place, and large at a second press.
					await w.say("Show me paying");
					await browser.wait(loaded(2, 1));
					const film = `${shown(2)}.querySelector("video")`;
					assert.deepEqual(await browser.evaluate(`[${film}.paused, ${film}.muted]`), [true, true]);
					await browser.evaluate(`${shown(2)}.scrollIntoView({ block: "center" })`);
					await w.shot("film");
					// All of the answer is there, with what stands under it.
					await browser.wait(
						`${shown(2)}.closest("article").querySelector("[data-transcript-answer-foot]") !== null`,
					);
					await pause(400);
					assert.equal(
						await browser.evaluate(
							`${shown(2)}.querySelector("[data-visuals-shot] + span").getBoundingClientRect().width > ${film}.getBoundingClientRect().width`,
						),
						true,
						"alone, its words have the line",
					);
					const top = `Math.round(${shown(2)}.getBoundingClientRect().top)`;
					const stood = await browser.evaluate(top);
					// As a finger or a mouse does it: a script's press counts as the keyboard's.
					await browser.click("[data-visuals-film]");
					await browser.wait(`${film}.currentTime > 0.1 && ${film}.muted`);
					assert.equal(await browser.evaluate(there(VIEWER)), false);
					await browser.click("[data-visuals-film]");
					await browser.wait(`document.querySelector("${VIEWER} video")?.currentTime > 0.1`);
					assert.deepEqual(
						await browser.evaluate(
							`(() => { const { muted, controls } = document.querySelector("${VIEWER} video"); return [muted, controls, ${film}.paused]; })()`,
						),
						[true, true, true],
					);
					await pause(400);
					await w.shot("film-large");
					await browser.back();
					await browser.wait(`!${there(VIEWER)}`);
					await pause(400);
					assert.equal(await browser.evaluate(top), stood, "the chat stays where it was");

					// What isn't there keeps its words and its path, and says why in the same line.
					await w.say("And the rest?");
					const words = (nth: number) =>
						browser.evaluate<string>(`${shown(nth)}.innerText.replace(/\\s+/g, " ").trim()`);
					await browser.wait(`${places}.length === 7 && ${shown(5)}.dataset.visualsShown === "missing"`);
					await browser.wait(loaded(6, 1));
					assert.equal(
						await browser.evaluate(`${shown(3)}.querySelector("[title]").textContent`),
						"The old cart · No longer there",
					);
					assert.match(await words(4), /^The poster: .*huge\.png · Too large to show here$/);
					assert.match(await words(5), /^The logo: .*broken\.png · Can't be shown$/);
					assert.match(await words(6), /Later · No longer there$/);
					await browser.evaluate(`${shown(5)}.scrollIntoView({ block: "center" })`);
					await w.shot("missing");
					assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);

					// Opened again, the chat is at its end and all of it stands there again.
					await browser.evaluate(
						`(() => { const list = document.querySelector("[data-transcript-scroller]"); list.scrollTop = getComputedStyle(list).flexDirection === "column-reverse" ? 0 : list.scrollHeight; })()`,
					);
					await pause(300);
					await browser.reload();
					await browser.wait(`${places}.length === 7`);
					await pause(600);
					const left = await browser.evaluate<number>(
						`(() => { const list = document.querySelector("[data-transcript-scroller]"); return Math.round(Math.abs(list.scrollHeight - list.clientHeight - Math.abs(list.scrollTop))); })()`,
					);
					assert.ok(left <= 4, `${left} from its end`);
					await browser.evaluate(`${shown(0)}.scrollIntoView({ block: "center" })`);
					await browser.wait(loaded(0, 2));
					await w.shot("again");
					assert.deepEqual(browser.errors, []);
					assert.deepEqual(server.errors, []);
				} catch (error) {
					await w.shot("failed");
					console.log(browser.errors, server.errors);
					throw error;
				} finally {
					await w.close();
				}
			},
		);
});
