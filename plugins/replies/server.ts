// The replies on the server: what each person has chosen for their sessions, and what a session's worker asks of it.
import {
	allow,
	BACKGROUND_CONTEXT,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
	invalid,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type Self,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, serveSelections } from "@earendil-works/pi-roam/v1/server";
import { CHOICES_MAX, Choices, isWanted, mayOpen, maySend, offFor, serveChoices } from "./choices.ts";
import { ArchiveHolds, OffAtFirst, SessionActions, SessionLines } from "./contract.server.ts";
import { Fitting, MyChoice, SessionChoice, Thread } from "./contract.ts";
import { archive, fittingIn, OPENS } from "./fitting.ts";
import { repliesPlugin } from "./plugin.ts";
import { standingOf } from "./thread.ts";
import { WaitsForMe } from "./waits.ts";

export default defineFacet((host) => {
	host.serve(SessionLines, { compose: (table) => table.map(({ value }) => value) });
	host.serve(OffAtFirst, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(SessionActions, { compose: (table) => table.flatMap(({ value }) => value) });
	host.serve(ArchiveHolds, { compose: (table) => table.map(({ value }) => value) });
	contribute(host, repliesPlugin.id("archive"), (self) => {
		self.contribute(SessionActions, [archive(self.registry(ArchiveHolds)), ...OPENS]);
	});
	serveChoices(host);
	serveSelections(host, [WaitsForMe]);
	host.serve(
		MyChoice,
		(_params, principal, _admitted, self) => {
			// Only people are let in, below.
			if (principal.kind !== "person") throw invalid("args", "replies: only a person has a choice");
			const { person } = principal;
			const choices = self.get(Choices, {});
			const offAtFirst = offAtFirstFor(self, person);
			return {
				off: self.derive(
					[self.liveQuery(choices.rows.of, { person }, { first: CHOICES_MAX }), offAtFirst],
					([{ rows }, atFirst]) => offFor(rows, atFirst),
				),
				set: ({ session, on }, ctx) => choices.choose({ person, session, on }, ctx),
			};
		},
		{ admit: (_params, { kind }) => constant(kind === "person" ? IN : deny("replies: only a person has a choice")) },
	);
	host.serve(
		SessionChoice,
		({ session }, _principal, _admitted, self) => {
			const choices = self.get(Choices, {});
			const offAtFirst = self.registry(OffAtFirst);
			const runtime = self.registry(ServerRuntime);
			return {
				wanted: ({ said }, ctx) =>
					runtime.value.host.root((server) => isWanted(session, said, offAtFirst.value, server), ctx),
				set: ({ person, on }, ctx) => choices.choose({ person, session, on }, ctx),
			};
		},
		{
			admit: ({ session }, principal) => constant(isOwn(session, principal) ? IN : OUT),
		},
	);
	host.serve(
		Thread,
		({ session }, _principal, _admitted, self) => {
			const known = self.registry(SessionLines);
			const runtime = self.registry(ServerRuntime);
			return {
				standing: (_args, ctx) =>
					runtime.value.host.root((server) => standingOf(session, known.value, server), ctx),
			};
		},
		{ admit: ({ session }, principal) => constant(isOwn(session, principal) ? IN : OUT) },
	);
	host.serve(
		Fitting,
		({ session }, principal, _admitted, self) => {
			const actions = self.registry(SessionActions);
			const runtime = self.registry(ServerRuntime);
			return {
				now: (_args, ctx) =>
					runtime.value.host.root(async (server) => {
						const to = principal.kind === "person" ? "press" : "suggest";
						if (principal.kind === "person" && !(await maySend(session, principal.person, server))) return [];
						const fit = await fittingIn(session, actions.value, to, server);
						return fit.map(({ id, says, ends }) => ({ id, says, ends: ends === true }));
					}, ctx),
			};
		},
		{
			admit: ({ session }, principal) =>
				constant(principal.kind === "person" || isOwn(session, principal) ? IN : OUT),
		},
	);
});

/**
 * The sessions where the replies are off at first, of those `person` may open: nobody hears that there are others. One
 * opened to them later joins as the list changes or their page comes anew; until then no model is asked there either.
 */
function offAtFirstFor(self: Self<PiRoamPrincipal>, person: PersonId) {
	const all = self.registry(OffAtFirst);
	const runtime = self.registry(ServerRuntime);
	const theirs = self.writable<OffAtFirst>([]);
	let asked = 0;
	const look = async (context: Context) => {
		const mine = ++asked;
		const now = all.value;
		const may = await runtime.value.host.root(
			(server) => Promise.all(now.map(({ session }) => mayOpen(session, person, server))),
			context,
		);
		if (mine === asked) theirs.set(now.filter((_one, at) => may[at]));
	};
	self.on(all, () => {
		look(BACKGROUND_CONTEXT).catch((error: unknown) => reportError("replies: where they are off at first", error));
	});
	self.open(look, () => {
		asked = -1;
	});
	return theirs;
}

/** Only the session's own worker. */
const isOwn = (session: SessionId, principal: PiRoamPrincipal) =>
	principal.kind === "worker" && principal.session === session;
const IN = allow({});
const OUT = deny("replies: only the session itself");
