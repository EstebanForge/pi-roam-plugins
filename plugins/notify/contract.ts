// What the page, the server and the sessions share: a person's choices, this device's own state, what the page says of
// itself while the person looks at it, and what a session's worker says of its last answers.
import {
	anyOf,
	arr,
	attention,
	bool,
	int,
	marked,
	method,
	nullable,
	obj,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	touchedWithin,
	unread,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { notifyPlugin } from "./plugin.ts";

/** A time of the day, "22:00". */
const Time = str({ pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" });

export const ChoicesSchema = obj({
	/** Also what is done, besides what needs the person. */
	done: bool(),
	/** What it says, instead of only that there is something. */
	words: bool(),
	quiet: obj({ on: bool(), from: Time, to: Time }),
});
export type Choices = Static<typeof ChoicesSchema>;

/** How the person is told, on every device of theirs that is on. */
export const Choices = notifyPlugin.preference<Choices>("choices", {
	version: 1,
	schema: ChoicesSchema,
	default: { done: true, words: true, quiet: { on: false, from: "22:00", to: "07:00" } },
});

/** Whether the person wants to hear nothing of a session, or of all in a project: their own mark on its row. */
export const Muted = notifyPlugin.mark("muted", bool(), false);

const DAY = 24 * 60 * 60_000;

/** The sessions something may be told of: those Pi marks for the person, and those touched lately. */
export const LatelySessions = notifyPlugin.selection("lately", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: anyOf(
		attention("failed", "needs-you"),
		unread(ReadAt, SessionSummary.field("answeredAt")),
		// A new session's first answer: Pi keeps no mark of one the person has seen no answer in.
		touchedWithin(DAY),
	),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** What the person muted: sessions and projects. */
export const MutedPlaces = notifyPlugin.selection("muted-places", {
	kinds: [SessionWorkspace, Project],
	depth: "below",
	where: marked(Muted, true),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

/** Where this Pi's key for push services belongs: seeded once in Pi, nothing to open. */
export const KeysKind = notifyPlugin.thing("keys", {
	version: 1,
	seed: { name: "Notification keys", input: {} },
	input: obj({}),
	ticks: {},
});

/** A browser's own id, made there. */
const DeviceId = str({ min: 8, max: 64, pattern: "^[0-9a-f-]+$" });
const Zone = str({ min: 1, max: 80 });

/** What an app shows on its own: the newest note for a device with no push service behind it. */
const Note = obj({ n: int(), tag: str(), title: str(), body: str(), go: str() });

/** One browser of the person's, or one of their apps that shows the notes itself. */
export const Device = notifyPlugin.remote("device", {
	version: 2,
	params: { device: DeviceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {
		on: bool(),
		/** The key its browser subscribes with; `""` until it is there. */
		key: str(),
		/** The notifications that may still show: any other of ours is out of date. */
		out: arr(str()),
		/** The notes for an app that shows them itself, as the Pi Roam clients do; none until one comes. */
		notes: arr(Note),
	},
	methods: {
		turnOn: method(
			obj({
				endpoint: str({ min: 1, max: 2_000 }),
				p256dh: str({ min: 80, max: 100 }),
				auth: str({ min: 16, max: 40 }),
				origin: str({ min: 1, max: 300 }),
				zone: Zone,
				/** By the person's own press: it is answered with a first notification. */
				pressed: bool(),
			}),
		),
		/** Turns on an app that shows them itself, with no push service behind it. */
		turnOnNative: method(
			obj({
				origin: str({ min: 1, max: 300 }),
				zone: Zone,
				/** By the person's own press: it is answered with a first notification. */
				pressed: bool(),
			}),
		),
		turnOff: method(obj({})),
	},
});

/** Held by a page while it is in front, on the session or place it shows. Holding it is the whole of it. */
export const Front = notifyPlugin.remote(
	"front",
	{
		version: 1,
		params: { workspace: WorkspaceId },
		hostAddress: () => Server(),
		admission: obj({}),
		state: {},
	},
	{ linger: false },
);

/** What a session's worker says of its newest answers, for the server alone. */
export const Turns = notifyPlugin.remote("turns", {
	version: 3,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: {
		read: method(
			obj({
				/** Answers newer than this (epoch ms). */
				since: int(),
			}),
			obj({
				/** The newest first. */
				answers: arr(
					obj({
						at: int(),
						text: str(),
						/** Who waits for it; `null`: nobody. */
						person: nullable(str()),
					}),
				),
				/** The last run, whatever came of it: whether its failure is to be told, and to whom alone. */
				last: obj({ fails: bool(), person: nullable(str()) }),
			}),
		),
	},
});
