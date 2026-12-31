// The replies turned off and on on a real server with a real session, and no page open: by a person and by the agent they
// ask, kept over a restart, each person's own, and no model asked while nobody there wants any.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey, InputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { makeWorkspace, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionPresence, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	SessionDebug,
	type StepsPage,
	type Usage,
} from "../../../node_modules/@earendil-works/pi-roam/plugins/debug/own.ts";
import { MyChoice, Replies } from "../contract.ts";
import { repliesPlugin } from "../plugin.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const main = ROOT_CONVERSATION as ConversationKey;
/** What the test model answers a request with no answer in it: the session's own first, and each for replies. */
const LIST = JSON.stringify({ key: null, replies: ["Commit it"] });
const turns = (on: boolean) => callAnswer("codemode", { code: `return await tools.suggested_replies({ on: ${on} });` });

let t: TestServer;
let ann: PagePerson;
let kim: PagePerson;
let session: SessionId;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	ann = await machineOwner(t, context);
});
afterEach(async () => {
	assert.deepEqual(t.errors, []);
	await t.close(context);
});

const begin = async (script: readonly string[] = [LIST, "Done.", "Done again.", "And again."]) => {
	const workspace = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(t, { workspace: pi, by: ann, script }, context);
		const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } } as const;
		const by = { kind: "person", person: ann.person } as const;
		return (await makeWorkspace(things, SessionWorkspace, { workspace: pi, name: "Cart", input, by }, ctx)).workspace;
	}, context);
	session = sessionOf(workspace);
	return workspace as WorkspaceId;
};

/** `who` says something, and the agent has answered; what a model was asked for beside that is over too. */
const say = async (who: PagePerson | Extract<InputAuthor, { kind: "plugin" }>) => {
	const author = who.kind === "plugin" ? who : ({ kind: "person", person: who.person, name: who.name } as const);
	const before = (await answers()).length;
	await t.host.root(
		async (ctx) =>
			(await ctx.get(SessionControl, { session })).send(
				{ text: "Go on.", author, requestId: crypto.randomUUID() },
				ctx,
			),
		context,
	);
	for (let tries = 0; (await answers()).length === before; tries++) {
		assert.ok(tries < 200, "the agent answers");
		await pause(50);
	}
	await pause(1_000);
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const answers = () =>
	t.host.root(
		async (ctx) => (await (await ctx.get(SessionControl, { session })).answer({ entries: 60 }, ctx)).answers,
		context,
	);
const choose = async (who: PagePerson, on: boolean) =>
	(await t.client(who, context)).root(async (ctx) => (await ctx.get(MyChoice, {})).set({ session, on }, ctx), context);
const offFor = async (who: PagePerson) =>
	(await t.client(who, context)).root(
		async (ctx) => [...(await until((await ctx.get(MyChoice, {})).off, () => true, within("the choice", ctx)))],
		context,
	);
const suggested = async () =>
	(await t.client(ann, context)).root(async (ctx) => {
		const held = await ctx.get(Replies, { session, conversation: main });
		assert.ok(held.suggested, "Ann may write there");
		return (
			(await until(held.suggested, () => true, within("the replies", ctx)))?.steps.map((step) =>
				step.kind === "say" ? step.text : step.action,
			) ?? null
		);
	}, context);

/** Turns on Pi's own look into a session, off at first: what its models were asked for stands in there. */
const lookInto = async () => {
	const { plugins } = (await t.host.registry(ServerRuntime, context)).value;
	await plugins.change({ kind: "switch", request: { plugins: ["pi.debug"], on: true } }, context);
};
const tokens = ({ input, output, cacheRead, cacheWrite }: Usage) => input + output + cacheRead + cacheWrite;
/** What was spent on requests that are no answer of the session's own (tokens): those for replies. */
const spentOnReplies = async () =>
	(await t.client(ann, context)).root(async (ctx) => {
		const debug = await ctx.get(SessionDebug, { session });
		assert.ok(debug.conversation && debug.steps, "Ann may look into it");
		const { docs } = (await debug.conversation({ conversation: main }, ctx)) as {
			docs: { "pi.usage": { models: Record<string, Usage> } };
		};
		const { steps } = (await debug.steps({ conversation: main, limit: 100 }, ctx)) as StepsPage;
		const own = steps.flatMap(({ messages }) =>
			messages.map((one) => (one.role === "assistant" ? tokens(one.usage) : 0)),
		);
		const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);
		return sum(Object.values(docs["pi.usage"].models).map(tokens)) - sum(own);
	}, context);

describe("the replies of one conversation", () => {
	it("are off for good once turned off, with no model asked, and come with the next answer once on again", async () => {
		await lookInto();
		await begin();
		await say(ann);
		assert.deepEqual(await suggested(), ["Commit it"]);
		const spent = await spentOnReplies();
		assert.ok(spent > 0, "a model was asked");
		await choose(ann, false);
		await say(ann);
		assert.deepEqual([await suggested(), await spentOnReplies()], [null, spent]);
		t = await t.restart(context);
		assert.deepEqual(await offFor(ann), [session]);
		await say(ann);
		assert.deepEqual([await suggested(), await spentOnReplies()], [null, spent]);
		await choose(ann, true);
		assert.deepEqual(await offFor(ann), []);
		await say(ann);
		assert.deepEqual(await suggested(), ["Commit it"]);
		assert.ok((await spentOnReplies()) > spent, "asked again");
	});

	it("are off in that conversation alone", async () => {
		await begin();
		await choose(ann, false);
		await begin();
		await say(ann);
		assert.deepEqual(await suggested(), ["Commit it"]);
	});

	it("are each person's own, and asked for while one there wants them", async () => {
		await lookInto();
		const workspace = await begin();
		kim = await person(t, { name: "Kim", in: [workspace] }, context);
		await choose(ann, false);
		assert.deepEqual([await offFor(ann), await offFor(kim)], [[session], []]);
		await say(ann);
		assert.equal(await spentOnReplies(), 0, "Kim may come, and never did");
		// Kim has it open, and is gone again.
		await (await t.client(kim, context)).root(async (ctx) => {
			await until((await ctx.get(SessionPresence, { session })).count, (n) => n > 0, within("Kim", ctx));
			await say(ann);
		}, context);
		const spent = await spentOnReplies();
		assert.ok(spent > 0, "Kim is there");
		await choose(kim, false);
		await say(kim);
		assert.equal(await spentOnReplies(), spent, "both turned them off");
		await choose(kim, true);
		await say(ann);
		assert.ok((await spentOnReplies()) > spent, "Kim has said something there");
	});

	it("are turned off and on by the agent, for the person who asks", async () => {
		const workspace = await begin([LIST, turns(false), "They are off.", "Done.", turns(true), "They are on."]);
		kim = await person(t, { name: "Kim", in: [workspace] }, context);
		await say(ann);
		await say(kim);
		assert.deepEqual([await offFor(ann), await offFor(kim)], [[], [session]]);
		await say(ann);
		await say(kim);
		assert.deepEqual([await offFor(ann), await offFor(kim)], [[], []]);
		assert.deepEqual((await answers()).map(({ text }) => text).slice(1), ["They are off.", "Done.", "They are on."]);
	});

	it("are not turned off by an agent no person has asked", async () => {
		await begin([LIST, turns(false), "I could not."]);
		const plugin = { kind: "plugin", plugin: repliesPlugin.name, name: "Test" } as const;
		await say(plugin);
		await say(plugin);
		assert.deepEqual((await answers()).map(({ text }) => text).slice(1), ["I could not."]);
		assert.deepEqual(await offFor(ann), []);
	});
});
