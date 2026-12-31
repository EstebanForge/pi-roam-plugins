// The replies on a session's worker: asked of a cheap model when a run of the main conversation ends with an
// answer, kept per conversation, and taken away when the next run starts. No model is asked while nobody there wants
// them. And the agent's tool that turns them off and on for the person who asks it to.
import {
	BACKGROUND_CONTEXT,
	bool,
	type Context,
	contribute,
	defineFacet,
	obj,
	type PersonId,
	type Reference,
	reportError,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { type ConversationKey, conversationKey, inputAuthor } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	admitBySessionAccess,
	defineExtension,
	type EntryId,
	GenerationTask,
	hook,
	type RunEndApi,
	recordUsage,
	WorkerBusy,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	HarnessPlugins,
	type InterfaceHeld,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { askedIn, INSTRUCTIONS, QUOTED_MAX, quoted } from "./ask.ts";
import { abilities } from "./can.ts";
import { type Callable, cheapModel } from "./cheap.ts";
import { Fitting, Replies, SessionChoice, type Suggested, Thread } from "./contract.ts";
import { AnswerOffers, type Offered, offeredIn } from "./contract.worker.ts";
import { ARCHIVE, FILE } from "./ids.ts";
import { fileIn } from "./names.ts";
import { repliesPlugin } from "./plugin.ts";
import { Store, serveStore } from "./store.ts";
import { type Turn, textOf, turnOf } from "./turns.ts";

/** How long the model may take: later, the person has moved on. */
const TIMEOUT = 60_000;
/** How many entries one read takes, and how many are read at most: tool calls and results are entries too. */
const PAGE = 100;
const ENTRIES_MAX = 2_000;
/** Some 6,000 tokens in and 100 out. */
const IN_PER_OUT = 60;
/** The agent's tool by name. */
const SWITCH = "suggested_replies";

export default defineFacet((host) => {
	serveStore(host);
	host.serve(AnswerOffers, { compose: (table) => table.map(({ value }) => value) });
	host.serve(
		Replies,
		({ conversation }, _principal, _admitted, self) => {
			const kept = self.get(Store, {}).kept.at(conversation);
			return {
				suggested: () => self.derive([kept], ([now]) => now.suggested),
				stepsOf: () => self.derive([kept], ([now]) => now.stepsOf),
			};
		},
		{ admit: admitBySessionAccess(Replies) },
	);
	contribute(host, repliesPlugin.id("asking"), (self) => {
		const store = self.get(Store, {});
		const harness = self.registry(SessionHarness);
		const settings = self.registry(SessionSettings);
		const runtime = self.registry(WorkerRuntime);
		const code = self.registry(ModelProviderCode);
		const readers = self.registry(AnswerOffers);
		let held: readonly InterfaceHeld<typeof ModelProvider>[] = [];
		thingHarness(self, ModelProvider, (things) => {
			held = things;
			return {};
		});
		const busy = self.writable(0);
		self.contribute(WorkerBusy, busy);
		/** The request under way, by conversation: the next run aborts it. */
		const asking = new Map<ConversationKey, AbortController>();
		/** The writes in the order they were asked for. */
		let writes: Promise<unknown> = Promise.resolve();
		/** `stepsOf`: the answer whose own next steps they are. */
		const put = (conversation: ConversationKey, suggested: Suggested | null, stepsOf?: number) => {
			writes = writes
				.then(async () => {
					// Every request of a run takes the replies away: only the first finds any.
					const now = await store.kept.get(conversation, BACKGROUND_CONTEXT);
					if (suggested === null && !now?.suggested) return;
					await store.put(
						{ conversation, suggested, ...(stepsOf !== undefined && { stepsOf }) },
						BACKGROUND_CONTEXT,
					);
				})
				.catch((error: unknown) => reportError("replies: keeping the replies", error, BACKGROUND_CONTEXT));
		};
		self.open(
			async () => asking,
			(open) => {
				for (const controller of open.values()) controller.abort();
			},
		);

		/** Asks or tells the server what the people of this session want. */
		const choice = <T>(
			does: (choice: Reference<typeof SessionChoice>, ctx: Context) => Promise<T>,
			context: Context,
		): Promise<T> => {
			const { session, host: worker } = runtime.value;
			return worker.root(async (ctx) => does(await ctx.get(SessionChoice, { session }), ctx), context);
		};

		const ask = async (conversation: ConversationKey, answer: EntryId, api: RunEndApi) => {
			const durable = harness.value?.durable;
			if (durable === undefined) return;
			const controller = new AbortController();
			asking.get(conversation)?.abort();
			asking.set(conversation, controller);
			busy.set(busy.value + 1);
			const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(TIMEOUT)]);
			const context = withAbortSignal(signal, BACKGROUND_CONTEXT);
			try {
				const { turns, said } = await turnsUpTo(api, answer, context);
				if (!(await choice((held, ctx) => held.wanted({ said }, ctx), context))) return;
				const agent = await (await durable.conversation(api.conversationId, context))?.agent(context);
				const chosen = agent?.model;
				if (!chosen || turns.at(-1)?.by !== "agent") return;
				const own = api.models.getModel(chosen.provider, chosen.modelId);
				// The replies do without it, should it fail.
				const { session, host: worker } = runtime.value;
				const standing = worker
					.root(async (ctx) => (await ctx.get(Thread, { session })).standing({}, ctx), context)
					.catch(() => []);
				const pressable = worker
					.root(async (ctx) => (await ctx.get(Fitting, { session })).now({}, ctx), context)
					.catch(() => []);
				const asked: Callable | undefined =
					(await cheapModel(
						{ session, host: worker, held, code: (kind) => code.value.get(kind)?.value },
						{ provider: chosen.provider, own: chosen.modelId, inPerOut: IN_PER_OUT, orOwn: false },
						context,
					)) ??
					(own && { models: api.models, model: own });
				if (asked === undefined) return;
				const { models, model } = asked;
				// Which file is the answer's to say.
				const file = fileIn(turns.at(-1)?.text ?? "");
				const press = (await pressable).flatMap((one) => {
					// Kept as Archive, whichever plugin has the last step now: the page shows the one that fits by then.
					if (one.ends) return [{ ...one, id: ARCHIVE }];
					if (one.id !== FILE) return [one];
					return file === undefined ? [] : [{ ...one, says: `${one.says} It is ${file}.`, of: file }];
				});
				const around = { thread: await standing, can: abilities(agent), press };
				const message = await models.completeSimple(
					model,
					{
						systemPrompt: INSTRUCTIONS,
						messages: [{ role: "user", content: quoted(turns, around), timestamp: Date.now() }],
					},
					// Asked once: nothing would read a cache entry.
					{ signal, cacheRetention: "none" },
				);
				// What it cost counts whatever came of it.
				await durable.commit(
					(tx) => recordUsage(tx, api.conversationId, "models", `${model.provider}/${model.id}`, message.usage),
					BACKGROUND_CONTEXT,
				);
				if (controller.signal.aborted) return;
				if (message.stopReason !== "stop")
					throw new Error(message.errorMessage ?? `the model ended with ${message.stopReason}`);
				const given = askedIn(textOf(message.content), press);
				if (given === undefined) throw new Error("the model answered no list");
				const { key } = given;
				if (given.steps.length > 0 || key !== null) put(conversation, { answer, steps: [...given.steps], key });
			} catch (error) {
				if (!controller.signal.aborted) reportError("replies: asking for replies", error, BACKGROUND_CONTEXT);
			} finally {
				if (asking.get(conversation) === controller) asking.delete(conversation);
				busy.set(busy.value - 1);
			}
		};

		/** The next steps the answer brings itself; none while it waits for a form or a choice; else a model's guess. */
		const suggest = async (conversation: ConversationKey, answer: EntryId, api: RunEndApi) => {
			let offered: Offered | undefined;
			// The next run aborts it, as it does a request.
			const controller = new AbortController();
			asking.get(conversation)?.abort();
			asking.set(conversation, controller);
			try {
				const page = await api.entries(
					{ maxEntryId: answer, order: "descending" },
					1,
					undefined,
					BACKGROUND_CONTEXT,
				);
				const last = page.items[0];
				const turn = last === undefined ? undefined : turnOf(last, "people");
				if (turn?.by === "agent") offered = offeredIn(readers.value, turn.text);
			} catch (error) {
				reportError("replies: reading the answer", error, BACKGROUND_CONTEXT);
			}
			if (controller.signal.aborted) return;
			if (offered !== undefined && offered.steps.length > 0)
				put(
					conversation,
					{ answer, steps: offered.steps.map((text) => ({ kind: "say", text })), key: null },
					answer,
				);
			else if (offered?.asks !== true) await ask(conversation, answer, api);
		};

		self.contribute(HarnessPlugins, [
			defineExtension({
				name: repliesPlugin.id("asking"),
				tools: [
					defineTool({
						name: SWITCH,
						description:
							"Turns the suggested replies above the message box off or on in this conversation, for the person who asks for it. Only when they ask: never by yourself. They are on at first in most conversations, off in some. Nothing else of theirs or of others changes.",
						parameters: obj({ on: bool() }),
						structuredOutputSchema: obj({ on: bool() }),
						scope: "main",
						execute: async ({ on }, api, context) => {
							const history = await harness.value?.durable.conversation(api.conversationId, context);
							const person = history && (await lastToSpeak(history, context));
							if (person === undefined) throw new Error("replies: no person has asked for it here");
							await choice((held, ctx) => held.set({ person, on }, ctx), context);
							return answered({ on });
						},
					}),
				],
				hooks: [
					hook(GenerationTask, {
						beforeRequest: (_request, api) => {
							const conversation = conversationKey(api.conversationId);
							asking.get(conversation)?.abort();
							put(conversation, null);
							return undefined;
						},
						onRunEnd: (end, api) => {
							const conversation = conversationKey(api.conversationId);
							const now = settings.value;
							// People answer the main conversation; a subagent's report goes to the main agent.
							if (end.kind !== "answered" || end.reason !== "answer" || end.cut !== undefined) return;
							if (!now?.known || now.ended || now.main !== conversation) return;
							void suggest(conversation, end.answer, api);
						},
					}),
				],
			}),
		]);
	});
});

/** The person whose words came last in `history`; `undefined` where none said anything lately. */
async function lastToSpeak(history: Pick<RunEndApi, "entries">, context: Context): Promise<PersonId | undefined> {
	let read = 0;
	let cursor: Parameters<RunEndApi["entries"]>[2];
	do {
		const page = await history.entries({ order: "descending" }, PAGE, cursor, context);
		for (const entry of page.items) {
			const author = inputAuthor(entry);
			if (author?.kind === "person") return author.person;
		}
		read += page.items.length;
		cursor = page.next;
	} while (cursor !== undefined && read < ENTRIES_MAX);
	return undefined;
}

/**
 * What people said and the agent finally answered, up to entry `last`, oldest first: as much as a request quotes. And
 * who the people are that said it.
 */
async function turnsUpTo(
	api: RunEndApi,
	last: EntryId,
	context: Context,
): Promise<{ readonly turns: Turn[]; readonly said: PersonId[] }> {
	const turns: Turn[] = [];
	const said = new Set<PersonId>();
	let length = 0;
	let read = 0;
	let cursor: Parameters<RunEndApi["entries"]>[2];
	do {
		const page = await api.entries({ maxEntryId: last, order: "descending" }, PAGE, cursor, context);
		for (const entry of page.items) {
			const author = inputAuthor(entry);
			if (author?.kind === "person") said.add(author.person);
			const turn = turnOf(entry, "people");
			if (turn === undefined) continue;
			turns.push(turn);
			length += turn.text.length;
		}
		read += page.items.length;
		cursor = page.next;
	} while (cursor !== undefined && length < QUOTED_MAX && read < ENTRIES_MAX);
	return { turns: turns.reverse(), said: [...said] };
}
