// Watches for one person what Pi says waits for them: as that person, so it sees what they may see and what they have
// read. Everything here follows from how things stand now: a change only makes it look again.
import {
	type Ctx,
	isChordError,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	RequestInbox,
	reportError,
	SelectionList,
	type SelectionRow,
	sessionOf,
	untilAborted,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ReadAt, type SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { Choices, LatelySessions, MutedPlaces, Turns } from "./contract.ts";
import type { Delivery, Shown } from "./deliver.ts";
import { messages } from "./messages.ts";
import { notifyPlugin } from "./plugin.ts";
import * as rules from "./rules.ts";
import { BEGUN, LOOKED, type Store } from "./store.ts";
import { pause } from "./wait.ts";
import { lineOf } from "./words.ts";

type Server = Ctx<PiRoamPrincipal>;
type Row = SelectionRow<WorkspaceId>;
type Asked = Awaited<ReturnType<Reference<typeof RequestInbox>["actionablePage"]>>["rows"][number];

/** Changes come in groups: one look for all of them (ms). */
const SETTLE = 300;
/** How long a session's worker may take to say what it answered. */
const PATIENCE = 20_000;
/** Longer than any timer: looked at again at least so often. */
const LATEST = 15 * 60_000;
const TITLE_MAX = 80;
const DEEP = 20;

export type Beside = {
	readonly host: ServerRuntime["host"];
	readonly store: Reference<typeof Store>;
	readonly delivery: Delivery;
	/** The places in front of the person now, on any of their devices. */
	readonly front: (person: PersonId) => ReadonlySet<string>;
	/** Whether the agent of this session speaks to the person by itself (`speaks-to.ts`). */
	readonly speaks: (person: PersonId, session: string) => boolean;
	/** Where the person was last (a time zone). */
	readonly zone: (person: PersonId) => string;
};

export class Watcher {
	readonly #person: PersonId;
	readonly #beside: Beside;
	readonly #signal: AbortSignal;
	/** Looks again; nothing before the lists are there. */
	#look: () => void = () => {};

	constructor(person: PersonId, beside: Beside, signal: AbortSignal) {
		this.#person = person;
		this.#beside = beside;
		this.#signal = signal;
	}

	/** Something outside the lists changed: what is in front, the devices. */
	changed(): void {
		this.#look();
	}

	/** Watches until its signal ends it, and begins anew where Pi takes a list away. */
	async run(context: Parameters<typeof withAbortSignal>[1]): Promise<void> {
		const principal = { kind: "person", person: this.#person, name: "" } as const;
		for (let wait = 2_000; !this.#signal.aborted; wait = Math.min(wait * 2, 5 * 60_000)) {
			const began = Date.now();
			try {
				await this.#beside.host.root((ctx) => this.#watch(ctx), withAbortSignal(this.#signal, context), {
					principal,
				});
			} catch (error) {
				// Pi itself ends.
				if (this.#signal.aborted || isChordError(error, "released")) return;
				// Someone let in only further down has no list of all of Pi.
				if (wait === 2_000 && !isChordError(error, "forbidden"))
					reportError(`notify: watching for ${this.#person}`, error);
			}
			this.#look = () => {};
			if (Date.now() - began > 60_000) wait = 2_000;
			await pause(wait, this.#signal);
		}
	}

	async #watch(ctx: Server): Promise<void> {
		const at = { screen: notifyPlugin.id("watch"), workspace: PI_WORKSPACE };
		const [lately, muted, inbox, mine] = await Promise.all([
			ctx.get(SelectionList, { ...at, selection: LatelySessions.name }),
			ctx.get(SelectionList, { ...at, selection: MutedPlaces.name }),
			ctx.get(RequestInbox, {}),
			ctx.get(MyPreferences, { key: Choices.name }),
		]);
		const [sessions, mutes, revision, choices] = await Promise.all([
			lately.list.watch(ctx),
			muted.list.watch(ctx),
			inbox.revision.watch(ctx),
			mine.current.watch(ctx),
		]);
		const failed = Promise.withResolvers<never>();
		/** When something was first seen as not told. */
		const since = new Map<string, number>();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let busy = false;
		let again = false;
		const look = async () => {
			if (busy) {
				again = true;
				return;
			}
			busy = true;
			again = false;
			let next = LATEST;
			try {
				const { rows: asked } = await inbox.actionablePage({ limit: 50 }, ctx);
				next = await this.#pass(
					{
						rows: sessions.value.rows as readonly Row[],
						asked,
						muted: new Set(mutes.value.rows.map(({ row }) => row)),
						choices: readPreferenceValue(Choices, choices.value),
						since,
					},
					ctx,
				);
			} catch (error) {
				if (ctx.abortSignal?.aborted) return;
				reportError("notify: looking what waits", error);
				next = 60_000;
			} finally {
				busy = false;
			}
			soon(again ? SETTLE : next);
		};
		const soon = (ms: number) => {
			clearTimeout(timer);
			timer = setTimeout(() => void look(), Math.max(50, Math.min(ms, LATEST)));
		};
		this.#look = () => {
			if (busy) again = true;
			else soon(SETTLE);
		};
		for (const watch of [sessions, mutes, revision, choices]) {
			watch.start(async () => this.#look());
			void watch.closed.then(() => failed.reject(new Error("notify: a list ended")));
		}
		this.#look();
		try {
			await Promise.race([untilAborted(ctx), failed.promise]);
		} finally {
			clearTimeout(timer);
		}
	}

	/** One look at everything. Answers when to look again (ms), if nothing changes before. */
	async #pass(
		{
			rows,
			asked,
			muted,
			choices,
			since,
		}: {
			readonly rows: readonly Row[];
			readonly asked: readonly Asked[];
			readonly muted: ReadonlySet<string>;
			readonly choices: Choices;
			readonly since: Map<string, number>;
		},
		ctx: Server,
	): Promise<number> {
		const { store, delivery, front: frontOf, zone } = this.#beside;
		const person = this.#person;
		const now = Date.now();
		const found = [...rows.flatMap(foundIn), ...asked.map(foundOf)];
		let told: ReadonlyMap<string, rules.Told> = new Map((await this.#told(ctx)).map((row) => [row.key, row]));
		const save = async (changed: readonly rules.Told[], drop: readonly string[] = []) => {
			if (changed.length === 0 && drop.length === 0) return;
			await store.tell({ person, rows: [...changed], drop: [...drop] }, ctx);
			const next = rules.withRows(told, changed);
			for (const key of drop) next.delete(key);
			told = next;
		};
		const begun = told.get(BEGUN);
		// Its last device went meanwhile.
		if (begun === undefined) return LATEST;
		if (begun.place !== LOOKED) {
			const before = found.filter(({ stamp }) => stamp <= begun.stamp);
			await save([...before.map((one) => rules.passedOver(one, now)), { ...begun, place: LOOKED }]);
		}
		const front = frontOf(person);

		const seen = rules.seenOf(found, told, front);
		const failing = new Set(found.filter(({ from }) => from === "failure").map(({ place }) => place));
		const listed = new Set<string>(rows.map(({ row }) => row));
		// It works again: another failure is another one.
		const over = [...told.values()].filter(
			({ key, place }) => key.startsWith(FAILURE) && listed.has(place) && !failing.has(place),
		);
		const old = rules.forgotten(found, told, now).filter((key) => key !== BEGUN);
		const before = rules.outOf(told);
		await save(seen, [...over.map(({ key }) => key), ...old]);

		const fresh = rules.freshOf(found, told);
		const quietly: rules.Found[] = [];
		const waiting: rules.Found[] = [];
		for (const one of fresh)
			(front.has(one.place) || (await this.#isMuted(one.place, muted, ctx)) ? quietly : waiting).push(one);
		await save(quietly.map((one) => rules.passedOver(one, now)));

		const names = new Set(waiting.map(nameOf));
		for (const name of since.keys()) if (!names.has(name)) since.delete(name);
		for (const name of names) if (!since.has(name)) since.set(name, now);
		const left = (one: rules.Found) => (since.get(nameOf(one)) ?? now) + rules.GATHER - now;
		const quiet = rules.quietFor(choices.quiet, zone(person), now);
		const due = quiet > 0 ? [] : waiting.filter((one) => left(one) <= 0);
		if (due.length > 0) {
			const said = await Promise.all(due.map((one) => this.#said(one, rows, asked, ctx)));
			const telling: rules.Due[] = [];
			const silent: rules.Told[] = [];
			due.forEach((one, nth) => {
				const news = said[nth];
				if (news === undefined || (news.kind === "done" && !choices.done)) silent.push(rules.passedOver(one, now));
				else telling.push({ ...one, ...news });
			});
			const { notes, rows: changed } = rules.shown(telling, told, now, {
				several: (side, count) => messages(side === "needs" ? "severalNeed" : "severalDone", count),
			});
			// Known as told before it goes out: after a crash nothing comes twice.
			await save([...silent, ...changed]);
			const out = rules.outOf(told);
			for (const note of notes)
				await delivery.show(
					person,
					onScreen(note, choices.words),
					out,
					() => rules.outOf(told).includes(note.tag),
					ctx,
				);
		}
		const out = new Set(rules.outOf(told));
		const gone = before.filter((tag) => !out.has(tag));
		if (gone[0] !== undefined && seen.length > 0) await delivery.tidy(person, gone[0], [...out], ctx);
		const rest = waiting.filter((one) => !due.includes(one));
		if (rest.length === 0) return LATEST;
		return quiet > 0 ? quiet : Math.min(...rest.map(left));
	}

	async #told(ctx: Server): Promise<rules.Told[]> {
		const { told } = this.#beside.store;
		const all: rules.Told[] = [];
		let after: string | undefined;
		do {
			const page = await told.of.page(
				{ person: this.#person },
				200,
				ctx,
				after === undefined ? undefined : { after },
			);
			all.push(...page.items);
			after = page.next;
		} while (after !== undefined);
		return all;
	}

	/** Whether the person muted `place` or anything it is in. */
	async #isMuted(place: string, muted: ReadonlySet<string>, ctx: Server): Promise<boolean> {
		if (muted.size === 0) return false;
		let at: WorkspaceId | null = place as WorkspaceId;
		for (let step = 0; at !== null && step < DEEP; step++) {
			if (muted.has(at)) return true;
			const workspace: WorkspaceId = at;
			try {
				at = (await ctx.get(Workspace, { workspace })).info.value.parent;
			} catch {
				// A place above that isn't the person's to see, or a request of its own.
				return false;
			}
		}
		return false;
	}

	/** What `one` says; `undefined`: nobody waits for it. */
	async #said(
		one: rules.Found,
		rows: readonly Row[],
		asked: readonly Asked[],
		ctx: Server,
	): Promise<Pick<rules.Due, "kind" | "title" | "line" | "go"> | undefined> {
		const row = rows.find((each) => each.row === one.place);
		const title = short(row?.name ?? "");
		const go = `/at/w/${encodeURIComponent(one.place)}`;
		if (one.from === "request") {
			const request = asked.find(({ request }) => `${REQUEST}${request}` === one.key);
			if (request === undefined) return undefined;
			const inSession = one.place !== request.request;
			return {
				kind: "needs",
				title: title === "" ? short(request.asker || request.place) : title,
				line: lineOf(request.description || request.why) || messages("asks"),
				go: inSession ? go : `/-/~inbox/${encodeURIComponent(request.request)}?app=pi.coding.app`,
			};
		}
		if (row === undefined) return undefined;
		if (one.from === "asks") return { kind: "needs", title, line: messages("asks"), go };
		const turns = await this.#turns(row.row, readOf(row) ?? 0, ctx);
		if (one.from === "failure") {
			// Another agent hears of it, or it is another person's.
			if (turns !== undefined && !turns.last.fails) return undefined;
			if (turns !== undefined && turns.last.person !== null && turns.last.person !== this.#person) return undefined;
			return { kind: "failed", title, line: messages("stopped"), go };
		}
		const speaks = this.#beside.speaks(this.#person, one.place);
		const answer = turns?.answers.find(
			({ person, text }) => person === this.#person || (speaks && person === null && text !== NOTHING),
		);
		if (answer === undefined) return undefined;
		return { kind: "done", title, line: lineOf(answer.text) || messages("answered"), go };
	}

	/** What the session answered; `undefined` where its worker doesn't say. */
	async #turns(workspace: WorkspaceId, since: number, ctx: Server) {
		const context = withAbortSignal(AbortSignal.any([this.#signal, AbortSignal.timeout(PATIENCE)]), ctx);
		try {
			return await this.#beside.host.root(
				async (server) => (await server.get(Turns, { session: sessionOf(workspace) })).read({ since }, server),
				context,
			);
		} catch (error) {
			if (!this.#signal.aborted) reportError(`notify: reading what ${workspace} answered`, error);
			return undefined;
		}
	}
}

/** What an agent answers that has nothing for anyone. */
const NOTHING = "✓";
const FAILURE = "failure:";
const REQUEST = "request:";
const nameOf = ({ key, stamp }: rules.Found) => `${key}@${stamp}`;
const short = (title: string) => (title.length <= TITLE_MAX ? title : `${title.slice(0, TITLE_MAX - 1).trimEnd()}…`);

/** The newest answer the person has seen there; `undefined`: Pi knows of none. */
const readOf = (row: Row): number | undefined => {
	const read = row.marks[ReadAt.name];
	return typeof read === "number" ? read : undefined;
};

/** What Pi marks a session with: failed, asking, or an answer not seen. Nothing while it works. */
function foundIn(row: Row): rules.Found[] {
	const place = row.row;
	switch (row.attention) {
		case "working":
			return [];
		case "failed":
			return [{ key: `${FAILURE}${place}`, place, from: "failure", stamp: row.touchedAt }];
		case "needs-you":
			return [{ key: `asks:${place}`, place, from: "asks", stamp: row.touchedAt }];
		case "none": {
			const answered = (row.summary as SessionSummary | null)?.answeredAt ?? 0;
			if (answered <= (readOf(row) ?? 0)) return [];
			return [{ key: `answer:${place}`, place, from: "answer", stamp: answered }];
		}
	}
}

const foundOf = ({ request, raisedAt, conversation }: Asked): rules.Found => ({
	key: `${REQUEST}${request}`,
	place: conversation?.session ?? request,
	from: "request",
	stamp: raisedAt,
});

/** A notification as it shows: with its words, or only that there is something. */
export function onScreen({ tag, kind, title, line, go }: rules.Note, words: boolean): Shown {
	if (words) return { tag, title, body: line, go };
	const several = tag === "needs" || tag === "done";
	const hidden = messages(kind === "done" ? "someDone" : "someNeeds");
	return { tag, title: several ? title : hidden, body: "", go };
}
