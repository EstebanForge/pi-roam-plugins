// What a press on a pill does by itself, by Pi and by the plugins that offer theirs, on a repository: the changes, a file
// and the next session. On a phone and on a desktop. Skipped without PI_ROAM_BROWSER_TESTS=1 and CHROMIUM_BIN;
// REPLIES_SHOTS=<folder> keeps screenshots.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
} from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	BROWSER_SKIP,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const BOX = "[data-coding-session] [data-message]";
const there = (selector: string) => `(document.querySelector(${JSON.stringify(selector)}) !== null)`;
const says = (text: string) => `document.body.textContent.includes(${JSON.stringify(text)})`;
const pill = (id: string) => `[data-replies-action="${id}"]`;
const PILLS = `JSON.stringify([...document.querySelectorAll("[data-replies] fieldset:not([data-waits]) :is(button, a)")].map((one) => one.textContent))`;
const [CHANGES, FILE, NEXT] = [
	"estebanforge.replies.changes",
	"estebanforge.replies.file",
	"estebanforge.replies.next",
] as const;

async function world(phone: boolean, signal: AbortSignal) {
	const top = await realpath(await mkdtemp(join(tmpdir(), "replies-shop-")));
	const root = join(top, "shop");
	await mkdir(root);
	const git = async (folder: string, ...args: string[]) =>
		(await promisify(execFile)("git", ["-C", folder, ...args])).stdout.trim();
	await git(root, "init", "-q", "-b", "main");
	await git(root, "config", "user.name", "Ann");
	await git(root, "config", "user.email", "ann@example.com");
	await writeFile(join(root, "package.json"), '{ "name": "shop" }\n');
	await git(root, "add", ".");
	await git(root, "commit", "-qm", "The shop");
	const page = await openPage(
		{
			plugins: [at("../"), TEST_MODEL_PROVIDER],
			leaveOut: ["onboarding"],
			as: owner,
			viewport: phone ? PHONE : DESKTOP,
			colorScheme: "light",
		},
		context,
	);
	const { browser, server } = page;
	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= page.close(context);
		return closing;
	};
	// A test that ran out of time still waits in its page: closed, it ends, and the process with it.
	signal.addEventListener("abort", () => void close().catch(() => {}));
	const shot = async (name: string) => {
		if (process.env.REPLIES_SHOTS === undefined) return;
		await pause(900);
		const clip = await browser.evaluate<object>("({ x: 0, y: 0, width: innerWidth, height: innerHeight, scale: 2 })");
		const { data } = (await browser.call("Page.captureScreenshot", { format: "png", clip })) as { data: string };
		const file = `actions-${phone ? "phone" : "desktop"}-${name}.png`;
		await writeFile(join(process.env.REPLIES_SHOTS, file), Buffer.from(data, "base64"));
	};
	/** A session in the shop whose agent answers `script`, the first of which every request for replies gets. */
	const session = (name: string, script: readonly string[]): Promise<SessionId> =>
		server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const provider = await testModelProvider(server, { workspace: pi, by: page.as, script }, context);
			const machines = await ctx.get(ThingsList, { workspace: pi, kind: ThisDevice.name, from: "" });
			const { rows } = await until(machines.list, (now) => now.rows.length > 0, within("this device", ctx));
			const location = { machine: rows[0]?.thing as string as MachineId, folder: root as FolderPath };
			const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
			const by = { kind: "person", person: page.as.person } as const;
			const input = { location: { kind: "folder", location }, model } as const;
			return sessionOf(
				(await makeWorkspace(things, SessionWorkspace, { workspace: pi, name, input, by }, ctx)).workspace,
			);
		}, context);
	const answersOf = (of: SessionId) =>
		server.host.root(
			async (ctx) =>
				(await (await ctx.get(SessionControl, { session: of })).answer({ entries: 60 }, ctx)).answers.length,
			context,
		);
	/** Said to `of` with no page: its answers are unread. */
	const tell = async (of: SessionId, times: number) => {
		for (let nth = 0; nth < times; nth++) {
			const before = await answersOf(of);
			const author = { kind: "person", person: page.as.person, name: page.as.name } as const;
			await server.host.root(
				async (ctx) =>
					(await ctx.get(SessionControl, { session: of })).send(
						{ text: "Go on.", author, requestId: crypto.randomUUID() },
						ctx,
					),
				context,
			);
			for (let tries = 0; (await answersOf(of)) === before; tries++) {
				assert.ok(tries < 200, "the agent answers");
				await pause(50);
			}
		}
	};
	const open = async (of: SessionId) => {
		await page.open(`/at/w/${of}?app=${CodingApp}`);
		await browser.wait(there(BOX));
	};
	const shows = async (...labels: string[]) => {
		const wanted = JSON.stringify(labels);
		for (let tries = 0; tries < 150 && (await browser.evaluate(PILLS)) !== wanted; tries++) await pause(100);
		assert.equal(await browser.evaluate(PILLS), wanted);
	};
	const press = async (id: string) => {
		await browser.evaluate(
			`document.querySelector(${JSON.stringify(pill(id))}).scrollIntoView({ inline: "center" })`,
		);
		await browser.click(pill(id));
	};
	const well = () => {
		assert.deepEqual(browser.errors, []);
		assert.deepEqual(server.errors, []);
	};
	return { page, browser, server, root, session, answersOf, tell, open, shows, press, shot, well, close };
}

/** Screenshots take a while. */
const timeout = process.env.REPLIES_SHOTS === undefined ? 45_000 : 110_000;

describe("a press on a pill", { concurrency: 2, skip: BROWSER_SKIP }, () => {
	for (const phone of [true, false]) {
		const where = phone ? "a phone" : "a desktop";
		it(`opens what there is, on ${where}`, { timeout }, async ({ signal }) => {
			const w = await world(phone, signal);
			const { browser } = w;
			try {
				await writeFile(join(w.root, "drawer.ts"), "export const drawer = 1;\n");
				await writeFile(join(w.root, "Report.md"), "# How it went\n\nFaster.\n");
				const steps = [{ do: FILE }, "Commit it", { do: CHANGES }];
				const own = await w.session("Cart", [
					JSON.stringify({ open: ["the commit"], close: null, replies: steps, key: null }),
					"It is faster now: what I measured is in `Report.md`. Nothing is committed yet.",
				]);
				await w.tell(own, 2);
				await w.open(own);
				await w.shows("Open Report.md", "Commit it", "See changes");
				await w.shot("row");
				const before = await w.answersOf(own);
				await w.press(FILE);
				await browser.wait(says("How it went"));
				await w.shot("file");
				await w.open(own);
				await w.shows("Open Report.md", "Commit it", "See changes");
				await w.press(CHANGES);
				await browser.wait(says("drawer.ts"));
				assert.equal(await w.answersOf(own), before, "nothing was said to the agent");
				w.well();
			} finally {
				await w.close();
			}
		});

		it(`goes to the next session that waits, on ${where}`, { timeout }, async (t) => {
			const w = await world(phone, t.signal);
			const { browser, page } = w;
			try {
				const other = await w.session("Export", ["Which orders shall it hold?", "And from when on?"]);
				// Read once, then answered with nobody there.
				await w.tell(other, 1);
				await w.open(other);
				await browser.wait(says("Which orders"));
				await pause(700);
				await page.open(`/?app=${CodingApp}`);
				await w.tell(other, 1);
				const steps = [{ do: NEXT }, { do: CHANGES }];
				const own = await w.session("Release", [
					JSON.stringify({ open: ["the build"], close: null, replies: steps, key: null }),
					"The build has started. It takes about forty minutes.",
				]);
				await w.tell(own, 2);
				await w.open(own);
				// Nothing is changed there, so nothing is offered to see.
				await w.shows("Next: Export");
				await w.shot("row-waiting");

				await w.press(NEXT);
				await browser.wait(there(`[data-coding-session="${other}"]`));
				w.well();
			} finally {
				await w.close();
			}
		});
	}
});
