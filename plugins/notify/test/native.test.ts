// An app that shows the notifications itself, as the Pi Roam Android client does: Pi leaves the note for its page to hand
// over, with no push service and no key.
import assert from "node:assert/strict";
import { after, describe, it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context, MyMarks, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ReadAt } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Device } from "../contract.ts";
import { LOOKED, Store } from "../store.ts";
import { at, piOf, until } from "./pi.ts";
import { receiver } from "./receiver.ts";

const service = await receiver();
after(() => service.close());
async function begin(test: TestContext) {
	const server: TestServer = await testServer({ plugins: [at("../"), TEST_MODEL_PROVIDER] }, context);
	test.after(() => server.close(context));
	const owner = await machineOwner(server, context);
	const pi = piOf(server, owner, service);
	const told = () =>
		pi.asServer(
			async (ctx) => (await (await ctx.get(Store, {})).told.of.page({ person: owner.person }, 100, ctx)).items,
		);
	const ready = () => until("the watcher begins", async () => (await told()).some(({ place }) => place === LOOKED));
	const mark = (row: WorkspaceId, name: string, value: unknown) =>
		pi.as(owner, async (ctx) => (await ctx.get(MyMarks, {})).set({ workspace: row, row, mark: name, value }, ctx));
	const devices = () =>
		pi.asServer(async (ctx) =>
			(await (await ctx.get(Store, {})).devices.all.page({}, 10, ctx)).items.map(({ device }) => device),
		);
	return { server, owner, pi, ready, mark, devices };
}

describe("an app with its own notifications", { concurrency: 2 }, () => {
	it("hears an answer without a push service, and loses it when read elsewhere", async (test) => {
		const { pi, ready, mark } = await begin(test);
		const project = await pi.project("Shop", ["**The cart has Apple Pay.** Try it on a phone."]);
		const session = await pi.session(project, "Add Apple Pay");
		const app = await pi.native("phone");
		await ready();
		assert.deepEqual(await pi.deviceOn(app), { on: true, out: [] });

		await pi.ask(session, "Add Apple Pay");
		await until("the note is left", async () => (await pi.notesOn(app)).some(({ tag }) => tag === session));
		const note = (await pi.notesOn(app)).find(({ tag }) => tag === session);
		assert.deepEqual(
			{ ...note, n: 0 },
			{ n: 0, tag: session, title: "Add Apple Pay", body: "The cart has Apple Pay.", go: `/at/w/${session}` },
		);
		assert.deepEqual((await pi.deviceOn(app)).out, [session]);

		await mark(session, ReadAt.name, Date.now());
		await until("it is taken back", async () => (await pi.deviceOn(app)).out.length === 0);
		await until("its note row is gone", async () => !(await pi.notesOn(app)).some(({ tag }) => tag === session));
	});

	it("shows the greeting when the person's press turns it on", async (test) => {
		const { pi, ready } = await begin(test);
		const app = await pi.native("greeted");
		await ready();
		await pi.as(app.me, async (ctx) =>
			(await ctx.get(Device, { device: app.id })).turnOnNative(
				{ origin: "http://127.0.0.1:7832", zone: "UTC", pressed: true },
				ctx,
			),
		);
		await until("the greeting is left", async () => (await pi.notesOn(app)).some(({ tag }) => tag === "works"));
		const note = (await pi.notesOn(app)).find(({ tag }) => tag === "works");
		assert.equal(note?.title, "Notifications work");
		assert.equal(note?.body, "Press one to open it in Pi.");
		assert.equal(note?.go, "/");
	});

	it("turns off, and leaves no note behind", async (test) => {
		const { pi, ready } = await begin(test);
		const app = await pi.native("off");
		await ready();
		await pi.as(app.me, async (ctx) =>
			(await ctx.get(Device, { device: app.id })).turnOnNative(
				{ origin: "http://127.0.0.1:7832", zone: "UTC", pressed: true },
				ctx,
			),
		);
		await until("the greeting is left", async () => (await pi.notesOn(app)).length === 1);
		await pi.as(app.me, async (ctx) => (await ctx.get(Device, { device: app.id })).turnOff({}, ctx));
		assert.deepEqual(await pi.deviceOn(app), { on: false, out: [] });
		assert.deepEqual(await pi.notesOn(app), []);
	});

	it("keeps every app of the person's, and leaves the note for each", async (test) => {
		const { pi, ready } = await begin(test);
		const one = await pi.native("one");
		const two = await pi.native("two");
		await ready();
		const project = await pi.project("Shop", ["Done."]);
		const session = await pi.session(project, "Cart");
		await pi.ask(session, "Do it");
		await until(
			"both hear it",
			async () =>
				(await pi.notesOn(one)).some(({ tag }) => tag === session) &&
				(await pi.notesOn(two)).some(({ tag }) => tag === session),
		);
		const devices = await pi.asServer(async (ctx) =>
			(await (await ctx.get(Store, {})).devices.all.page({}, 10, ctx)).items.map(({ device }) => device),
		);
		assert.deepEqual(devices.sort(), [one.id, two.id].sort());
	});
});
