// A session in a folder of its own with pictures and a film in it, made up, for the tests of what an answer shows.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	sessionOf,
	ThingsList,
} from "@earendil-works/pi-roam/v1";
import { CodingApp, Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	Browser,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const BESIDE = (process.env.VISUALS_BESIDE?.split(",") ?? []).filter((name) => name !== "");
export const SHOTS = process.env.VISUALS_SHOTS;
export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const page = (body: string) =>
	`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta name=viewport content="width=device-width"><style>*{box-sizing:border-box}body{margin:0;font:16px -apple-system,system-ui;color:#1c1b1a;background:#faf8f4;height:100vh;overflow:hidden}
main{padding:64px 20px}h1{font-size:28px;margin:0 0 20px}.i{display:flex;gap:14px;align-items:center;padding:14px 0;border-top:1px solid #e8e3da}.p{width:56px;height:56px;border-radius:12px}b{display:block;font-weight:600}small{color:#77716a}.i span{margin-left:auto}.t{display:flex;justify-content:space-between;font-weight:600;font-size:19px;border-top:1px solid #e8e3da;padding:18px 0 26px}
input{width:100%;height:50px;border:1px solid #d6d0c6;border-radius:12px;padding:0 14px;font:inherit;margin-bottom:10px;background:#fff}button{width:100%;height:54px;border:0;border-radius:14px;font:600 18px system-ui;color:#fff;background:#1c1b1a}
.wide{display:grid;grid-template-columns:220px 1fr;height:100vh}.wide nav{background:#1c1b1a;color:#cfc9be;padding:32px 24px;line-height:2.4}.wide section{padding:40px 48px}.c{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}.c div{background:#fff;border:1px solid #e8e3da;border-radius:14px;padding:20px;font-size:28px;font-weight:600}.c small{display:block;font-size:14px;font-weight:400}.b{display:flex;gap:14px;align-items:end;height:300px;margin-top:28px}.b i{flex:1;background:#5f8f7b;border-radius:8px 8px 0 0}
.s{position:fixed;inset:auto 0 0;background:#fff;border-radius:24px 24px 0 0;padding:28px 20px 44px;box-shadow:0 -8px 40px #0003;transform:translateY(105%);transition:transform .6s cubic-bezier(.2,.8,.2,1)}.on .s{transform:none}</style>${body}`)}`;
const CART = `<main><h1>Your cart</h1><div class=i><div class=p style="background:#d9c7a8"></div><div><b>Linen shirt</b><small>Sand, M</small></div><span>€59</span></div><div class=i><div class=p style="background:#8fa39a"></div><div><b>Canvas tote</b><small>Olive</small></div><span>€24</span></div><div class=t><span>Total</span><span>€83</span></div>`;
const BEFORE = page(
	`${CART}<input placeholder="Card number"><input placeholder="Name on card"><button>Pay €83</button></main>`,
);
const AFTER = page(
	`${CART}<button onclick="document.body.className='on'">Pay with Apple Pay</button></main><div class=s><b>Greenleaf Shop, €83.00</b><p>Visa •••• 4242</p><button>Confirm with Face ID</button></div>`,
);
const WIDE = page(
	`<div class=wide><nav>Orders<br>Products<br>Customers<br>Reports</nav><section><h1>This week</h1><div class=c><div>€4,210<small>Sales</small></div><div>68<small>Orders</small></div><div>€62<small>Average</small></div></div><div class=b>${[40, 62, 55, 80, 96, 71, 88].map((high) => `<i style="height:${high}%"></i>`).join("")}</div></section></div>`,
);

type Page = Pick<Browser, "call">;
/** The page as a phone (390 wide) or another width, at twice the pixels. */
export const sharp = (on: Page, width = 390, height = 844) =>
	on.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });

/** The files of `folder`: a shop's cart before and after, its office, a film, and some that can't be shown. */
async function draw(folder: string): Promise<void> {
	const browser = await Browser.start();
	try {
		await sharp(browser);
		await browser.open(BEFORE);
		await browser.screenshot(join(folder, "before.png"));
		await browser.open(AFTER);
		await browser.screenshot(join(folder, "after.png"));
		const frames = join(folder, ".frames");
		await mkdir(frames);
		await browser.evaluate("document.querySelector('button').click()");
		for (let nth = 0; nth < 24; nth++) await browser.screenshot(join(frames, `${String(nth).padStart(2, "0")}.png`));
		// A tone with it: nothing of it is heard before it is asked for.
		await promisify(execFile)(
			"ffmpeg",
			`-y -loglevel error -framerate 12 -i .frames/%02d.png -f lavfi -i sine=440 -shortest -pix_fmt yuv420p -c:v libx264 -c:a aac pay.mp4`.split(
				" ",
			),
			{ cwd: folder },
		);
		await sharp(browser, 1280, 800);
		await browser.open(WIDE);
		await browser.screenshot(join(folder, "office.png"));
	} finally {
		await browser.close();
	}
	await writeFile(join(folder, "broken.png"), "no picture");
	await writeFile(join(folder, "huge.png"), Buffer.alloc(20_000_001));
	await writeFile(join(folder, ".secret.png"), "hidden");
}

export type Shop = Awaited<ReturnType<typeof shop>>;
/** A Pi whose session "Apple Pay" gives `answers` of the files in `folder`, one at each turn. */
export async function shop(
	viewport: Viewport,
	answers: (folder: string) => readonly string[],
	signal: AbortSignal,
	more: readonly string[] = [],
) {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "visuals shown-")));
	await draw(folder);
	const opened = await openPage(
		{
			plugins: [at("../"), ...[...BESIDE, ...more].map((name) => at(`../../${name}/`)), TEST_MODEL_PROVIDER],
			leaveOut: ["onboarding"],
			as: owner,
			viewport,
			colorScheme: "light",
		},
		context,
	);
	const { browser, server } = opened;
	let closed: Promise<unknown> | undefined;
	const close = () => {
		closed ??= opened.close(context).finally(() => rm(folder, { recursive: true, force: true }));
		return closed;
	};
	signal.addEventListener("abort", () => void close());
	const by = { kind: "person", person: opened.as.person } as const;
	const session = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(
			server,
			{ workspace: pi, by: opened.as, script: answers(folder) },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const input = { folder, model };
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name: "Shop", input, by }, ctx);
		return (await makeWorkspace(things, SessionWorkspace, { workspace, name: "Apple Pay", input: {}, by }, ctx))
			.workspace;
	}, context);
	const control = <T>(run: (held: never, ctx: never) => Promise<T>) =>
		server.host.root(
			async (ctx) => run((await ctx.get(SessionControl, { session: sessionOf(session) })) as never, ctx as never),
			context,
		);
	return {
		browser,
		server,
		folder,
		session,
		by,
		close,
		opened,
		show: () => opened.open(`/at/w/${session}?app=${CodingApp}`),
		/** Has the person say `text`, and waits for the answer to be over. */
		say: async (text: string) => {
			const author = { ...by, name: "Ann" };
			// biome-ignore lint/suspicious/noExplicitAny: Pi's own, held by its contract.
			await control((held: any, ctx) => held.send({ text, author, requestId: crypto.randomUUID() }, ctx));
			// biome-ignore lint/suspicious/noExplicitAny: the same.
			while (((await control((held: any, ctx) => held.answer({}, ctx))) as { state: string }).state === "working")
				await pause(30);
		},
		shot: async (name: string) => {
			if (SHOTS === undefined) return;
			for (const scheme of ["dark", "light"] as const) {
				await browser.colorScheme(scheme);
				await pause(500);
				await browser.screenshot(
					join(SHOTS, `shown-${name}-${viewport.phone ? "phone" : "desktop"}-${scheme}.png`),
				);
			}
		},
		/** What the agent last said. */
		// biome-ignore lint/suspicious/noExplicitAny: the same.
		answer: async () => JSON.stringify(await control((held: any, ctx) => held.answer({}, ctx))),
		/** The session's agent, as the server has it. */
		agent: async (ctx: Ctx<PiRoamPrincipal>) => {
			const listed = await (
				await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" })
			).list.watch(ctx);
			const thing = listed.value.rows[0] === undefined ? undefined : idOf(AgentKind, listed.value.rows[0]);
			await listed.stop();
			if (thing === undefined) throw new Error("the session has no agent");
			return ctx.get(AgentKind.contract, { workspace: session, thing });
		},
		files: () => readdir(folder),
	};
}
