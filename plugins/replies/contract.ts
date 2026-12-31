// What the page reads of a session's worker: the replies suggested after a conversation's latest answer,
// and the words of that answer that matter most. And who wants them where, which the server keeps.
import {
	arr,
	bool,
	int,
	lit,
	method,
	nullable,
	obj,
	opt,
	PersonId,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { repliesPlugin } from "./plugin.ts";

/**
 * A next step: words to send to the agent, or an action a press does by itself (`contract.server.ts`), by its id;
 * `of`: what it is about, where there is more than one it could be, such as a file's path.
 */
export const Step = union([
	obj({ kind: lit("say"), text: str() }),
	obj({ kind: lit("do"), action: str(), of: opt(str()) }),
]);
export type Step = Static<typeof Step>;

/**
 * What is suggested on one answer (`answer`: its entry's id): the next steps, the best first; the words of the answer
 * to mark (`key`, as its Markdown has them).
 */
export const Suggested = obj({ answer: int(), steps: arr(Step), key: nullable(str()) });
export type Suggested = Static<typeof Suggested>;

/**
 * A conversation's suggested replies: `null` while the agent works, and when there are none. `stepsOf`: the last answer
 * (its entry's id) whose own next steps are the replies, or were before the agent went on. For people with Send.
 */
export const Replies = repliesPlugin.remote("replies", {
	version: 6,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { suggested: nullable(Suggested), stepsOf: nullable(int()) },
	methods: {},
	ticks: { send: { gives: ["suggested", "stepsOf"] } },
});

/**
 * The sessions in which the replies are off for the person asking, on their every device: those where they turned them
 * off, and those where they are off at first (`contract.server.ts`) and they didn't turn them on.
 */
export const MyChoice = repliesPlugin.remote("my-choice", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	state: { off: arr(SessionId) },
	methods: { set: method(obj({ session: SessionId, on: bool() })) },
});

/** What a session's own worker asks and tells of the people in it. */
export const SessionChoice = repliesPlugin.remote("session-choice", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** Whether anyone there wants replies; `said`: who has said something in the conversation. */
		wanted: method(obj({ said: arr(PersonId) }), bool()),
		set: method(obj({ person: PersonId, on: bool() })),
	},
});

/** Where a session stands beside what was said in it, for its own worker: a line for each thing known. */
export const Thread = repliesPlugin.remote("thread", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { standing: method(obj({}), arr(str())) },
});

/** The actions that may be done in a session now, for its own worker and for people who may write there. */
export const Fitting = repliesPlugin.remote("fitting", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { now: method(obj({}), arr(obj({ id: str(), says: str(), ends: bool() }))) },
});
