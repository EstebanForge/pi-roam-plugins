// The replies' switch in the menu of a row in Coding's sidebar, pressed the way there is on this screen.
import assert from "node:assert/strict";
import type { openPage } from "@earendil-works/pi-roam/v1/testing";

type Browser = Awaited<ReturnType<typeof openPage>>["browser"];

/** Opens the menu of `workspace`'s row, where the replies stand `stands`, and turns them the other way. */
export async function flipIn(
	browser: Browser,
	workspace: string,
	stands: "on" | "off",
	{ phone, shot }: { readonly phone: boolean; readonly shot: () => Promise<void> },
): Promise<void> {
	const row = `document.querySelector('[data-coding-row="${workspace}"]')`;
	const middle = (element: string) =>
		browser.evaluate<{ x: number; y: number }>(
			`(() => { const { x, y, width, height } = ${element}.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; })()`,
		);
	const press = async (element: string, button: "left" | "right" = "left") => {
		const point = { ...(await middle(element)), button, clickCount: 1 };
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
		await browser.call("Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...point });
		await browser.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
	};
	/** Once `element` stands where it stood for some frames: a press on what is on its way meets nothing. */
	const still = (element: string) =>
		browser.evaluate(
			`(async () => { for (let last, same = 0; same < 6; ) { await new Promise(requestAnimationFrame); const box = ${element}?.getBoundingClientRect(); const now = box && box.x + " " + box.y; same = now !== undefined && now === last ? same + 1 : 0; last = now; } })()`,
		);
	if (phone) {
		await browser.click("[data-coding-rail-open]");
		await browser.wait(`${row} !== null`);
		await still(row);
	}
	const more = `${row}.closest("[class*='_rail_line']").querySelector("[data-coding-more]")`;
	if (!phone) await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await middle(row)) });
	await still(more);
	await press(more);
	const item = `document.querySelector('[data-coding-action="estebanforge.replies.turn-${stands === "on" ? "off" : "on"}"]')`;
	await browser.wait(`${item} !== null`);
	await still(item);
	const seen = await browser.evaluate<string[]>(
		`[...document.querySelectorAll('[data-coding-action^="estebanforge.replies"]')].map((one) => [one.textContent, one.querySelector("svg").ariaLabel].join())`,
	);
	assert.deepEqual(seen, [`Suggested replies,${stands === "on" ? "On" : "Off"}`]);
	const height = await browser.evaluate<number>(`${item}.getBoundingClientRect().height`);
	assert.ok(!phone || height >= 44, `a finger's room (${height}px)`);
	await shot();
	await press(item);
	await browser.wait(`${item} === null`);
	if (
		phone &&
		!(await browser.evaluate(
			`document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("[data-coding-session]") !== null`,
		))
	)
		await browser.back();
}
