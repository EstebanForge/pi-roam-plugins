// What a person's phone hears of a real Pi with no page open: an answer they wait for, a question, a failure; and what it
// doesn't.
import assert from "node:assert/strict";
import { after, describe, it, type TestContext } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	MyMarks,
	Question,
	Request,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import { raiseAsServer, Things } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Choices, Front, Muted } from "../contract.ts";
import { GATHER } from "../rules.ts";
import { LOOKED, Store } from "../store.ts";
import { at, pause, piOf, until } from "./pi.ts";
import { receiver } from "./receiver.ts";

const service = await receiver();
process.env.NOTIFY_PUSH = service.origin;
after(() => service.close());

const GO = (session: WorkspaceId) => `/at/w/${session}`;
/** Long enough for anything that was going to be told. */
const QUIET = GATHER + 2_500;

/** A Pi of the test's own, closed with it. */
async function begin(test: TestContext) {
	const plugins = [at("../"), TEST_MODEL_PROVIDER];
	const server: TestServer = await testServer({ plugins }, context);
	test.after(() => server.close(context));
	const owner: PagePerson = await machineOwner(server, context);
	const pi = piOf(server, owner, service);
	const set = (change: Partial<typeof Choices.default>) =>
		pi.as(owner, async (ctx) =>
			(await ctx.get(MyPreferences, { key: Choices.name })).set(
				{ version: Choices.version, value: { ...Choices.default, ...change } },
				ctx,
			),
		);
	const mark = (row: WorkspaceId, name: string, value: unknown) =>
		pi.as(owner, async (ctx) => (await ctx.get(MyMarks, {})).set({ workspace: row, row, mark: name, value }, ctx));
	const told = () =>
		pi.asServer(
			async (ctx) => (await (await ctx.get(Store, {})).told.of.page({ person: owner.person }, 100, ctx)).items,
		);
	const ready = () => until("the watcher begins", async () => (await told()).some(({ place }) => place === LOOKED));
	return { server, owner, pi, set, mark, told, ready };
}

/** Each mostly waits: side by side they take as long as the longest. */
describe("a phone hears", { concurrency: 3 }, () => {
	it("the answer the person waits for, once, and takes it back when it is read elsewhere", async (test) => {
		const { pi, mark, ready } = await begin(test);
		const project = await pi.project("Shop", [
			"**The cart has Apple Pay.** Try it on a phone.",
			"And the total too.",
		]);
		const session = await pi.session(project, "Add Apple Pay");
		const phone = await pi.phone("one");
		await ready();
		await pi.ask(session, "Add Apple Pay");
		await until("the answer is told", () => pi.cameOn(phone).length > 0);
		const [first] = pi.cameOn(phone);
		assert.deepEqual(first?.note, {
			tag: session,
			title: "Add Apple Pay",
			body: "The cart has Apple Pay.",
			go: GO(session),
		});
		assert.deepEqual(first?.out, [session]);
		const sent = () => service.came.filter(({ path }) => path === phone.path);
		const [came] = sent();
		assert.ok(!came?.body.includes("Apple"), "the push service reads nothing");
		assert.equal(came?.headers.urgency, "high");
		assert.match(String(came?.headers.authorization), /^vapid t=/);

		await mark(session, ReadAt.name, Date.now());
		await until("it is taken back", () => pi.cameOn(phone).length > 1);
		const [, second] = pi.cameOn(phone);
		assert.equal(second?.note, undefined);
		assert.deepEqual(second?.out, []);
		assert.equal(sent()[1]?.headers.topic, sent()[0]?.headers.topic, "in its place, if it hasn't come yet");

		await pi.ask(session, "And the total?");
		await until("the next is told", () => pi.cameOn(phone).length > 2);
		assert.equal(pi.cameOn(phone)[2]?.note?.body, "And the total too.");
	});

	it("several as one", async (test) => {
		const { pi, ready } = await begin(test);
		const project = await pi.project("Shop", ["Done."]);
		const sessions = await Promise.all(["Cart", "Docs", "Login"].map((name) => pi.session(project, name)));
		const phone = await pi.phone("one");
		await ready();
		await Promise.all(sessions.map((session) => pi.ask(session, "Do it")));
		await until("they are told", () => (pi.cameOn(phone).at(-1)?.note?.title ?? "") === "3 finished");
		const last = pi.cameOn(phone).at(-1);
		assert.deepEqual(last?.out, ["done"]);
		assert.deepEqual(last?.note?.body.split(", ").sort(), ["Cart", "Docs", "Login"]);
		assert.equal(last?.note?.go, "/");
	});

	it("nothing of what a plugin asked by itself, but that it failed", async (test) => {
		const { pi, mark, ready } = await begin(test);
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Each morning");
		const phone = await pi.phone("one");
		await ready();
		// The person has been in it.
		await mark(session, ReadAt.name, 1);
		await pi.tell(session, "acme.reports");
		await pause(QUIET);
		assert.deepEqual(pi.cameOn(phone), []);
		await pi.withoutModels();
		await pi.tell(session, "acme.reports");
		await until("the failure is told", () => pi.cameOn(phone).length > 0);
		assert.equal(pi.cameOn(phone)[0]?.note?.body, "It stopped and needs you.");
	});

	it("a question to answer, until it is answered, also when only what needs them is told", async (test) => {
		const { owner, pi, set, ready } = await begin(test);
		await set({ done: false });
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Cart");
		const phone = await pi.phone("one");
		await ready();
		await pi.ask(session, "Do it");
		await pause(QUIET);
		assert.deepEqual(pi.cameOn(phone), [], "what is done isn't told");
		const { request } = await pi.asServer(async (ctx) => {
			const by = { kind: "plugin", plugin: "estebanforge.notify" } as const;
			const input = { question: "Euro or dollars?", choices: ["Euro", "Dollars"] };
			const given = { workspace: project, input, why: "Prices", by, key: "prices" };
			return raiseAsServer(await ctx.get(Things, {}), Question, given as never, ctx);
		});
		await until("the question is told", () => pi.cameOn(phone).length > 0);
		const { note } = pi.cameOn(phone)[0]!;
		assert.match(note?.body ?? "", /Euro or dollars\?/);
		assert.equal(note?.go, `/-/~inbox/${request}?app=pi.coding.app`);
		await pi.as(owner, async (ctx) =>
			(await ctx.get(Request, { request })).answer!({ answer: { text: "Euro" } } as never, ctx),
		);
		await until("it is taken back", () => pi.cameOn(phone).at(-1)?.note === undefined);
	});

	it("a failure, and the next one after it worked again", async (test) => {
		const { pi, ready } = await begin(test);
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Cart");
		const phone = await pi.phone("one");
		await ready();
		await pi.withoutModels();
		await pi.ask(session, "Do it");
		await until("the failure is told", () => pi.cameOn(phone).length > 0);
		assert.equal(pi.cameOn(phone)[0]?.note?.body, "It stopped and needs you.");
		await pi.ask(session, "Again");
		await until("the next one is told", () => pi.cameOn(phone).filter(({ note }) => note !== undefined).length > 1);
		assert.equal(pi.cameOn(phone).at(-1)?.note?.tag, session, "in place of the first");
	});

	it("nothing of what is in front of them, or muted, or of a session of someone else's", async (test) => {
		const { server, owner, pi, mark, ready } = await begin(test);
		const project = await pi.project("Shop", ["Done."]);
		const other = await pi.project("Other", ["Done."]);
		const [seen, muted, loud] = [
			await pi.session(project, "Seen"),
			await pi.session(other, "Muted"),
			await pi.session(project, "Loud"),
		];
		const phone = await pi.phone("one");
		const guest = await person(server, { name: "Bob" }, context);
		const theirs = await pi.phone("two", guest);
		await ready();
		await mark(other, Muted.name, true);
		const page = await server.client(owner, context);
		const leave = new AbortController();
		const front = page.root(async (ctx) => {
			await ctx.get(Front, { workspace: seen });
			await new Promise((resolve) => leave.signal.addEventListener("abort", resolve));
		}, context);
		await pause(300);
		for (const one of [seen, muted, loud]) await pi.ask(one, "Do it");
		await until("the other one is told", () => pi.cameOn(phone).length > 0);
		await pause(QUIET);
		leave.abort();
		await front;
		await pause(QUIET);
		assert.deepEqual(
			pi.cameOn(phone).map(({ note }) => note?.title),
			["Loud"],
			"seen once is seen",
		);
		assert.deepEqual(pi.cameOn(theirs), []);
	});

	it("only that there is something, where the words are to stay off the lock screen", async (test) => {
		const { pi, set, ready } = await begin(test);
		await set({ words: false });
		const project = await pi.project("Shop", ["The code is 4711."]);
		const session = await pi.session(project, "The merger");
		const phone = await pi.phone("one");
		await ready();
		await pi.ask(session, "Do it");
		await until("it is told", () => pi.cameOn(phone).length > 0);
		assert.deepEqual(pi.cameOn(phone)[0]?.note, {
			tag: session,
			title: "Something is done",
			body: "",
			go: GO(session),
		});
	});

	it("what came in the quiet hours when they end", async (test) => {
		const { pi, set, ready } = await begin(test);
		const hour = (from: number) =>
			`${String(new Date(Date.now() + from * 3_600_000).getUTCHours()).padStart(2, "0")}:00`;
		await set({ quiet: { on: true, from: hour(0), to: hour(2) } });
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Cart");
		const phone = await pi.phone("one");
		await ready();
		await pi.ask(session, "Do it");
		await pause(QUIET);
		assert.deepEqual(pi.cameOn(phone), []);
		await set({});
		await until("it is told", () => pi.cameOn(phone).length > 0);
	});

	it("no more once it is gone or signed out there, and nothing twice after a restart", async (test) => {
		const { server, owner, pi, ready } = await begin(test);
		const project = await pi.project("Shop", ["Done."]);
		const [one, two] = [await pi.session(project, "One"), await pi.session(project, "Two")];
		const [gone, out, here] = [await pi.phone("gone"), await pi.phone("out"), await pi.phone("here")];
		await ready();
		service.answers.set(gone.path, 410);
		await pi.asServer(async (ctx) => {
			const signIn = out.signIn;
			await (await ctx.get(SignIns, {})).revoke({ person: owner.person, signIn }, ctx);
		});
		await pi.ask(one, "Do it");
		await until("it is told", () => pi.cameOn(here).length > 0);
		assert.deepEqual(pi.cameOn(out), [], "signed out");
		const left = () =>
			pi.asServer(async (ctx) =>
				(await (await ctx.get(Store, {})).devices.all.page({}, 10, ctx)).items.map(({ device }) => device),
			);
		await until("both are forgotten", async () => (await left()).length === 1);
		assert.deepEqual(await left(), [here.id]);
		const again = await server.restart(context);
		test.after(() => again.close(context));
		await pause(QUIET);
		assert.equal(pi.cameOn(here).length, 1, "nothing twice");
		await piOf(again, owner, service).ask(two, "Do it");
		await until("it goes on after a restart", () => pi.cameOn(here).length > 1);
	});
});
