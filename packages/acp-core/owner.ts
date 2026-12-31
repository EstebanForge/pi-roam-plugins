// Whose sessions may be answered with a personal sign-in: only those where nobody but an owner of this Pi can write. A
// personal sign-in, such as a Claude plan or Antigravity's, belongs to the person who has it, and what someone else asks
// in a session would be asked with it.
import {
	type Ctx,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type SessionId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, RolePersons, SessionAccess } from "@earendil-works/pi-roam/v1/server";

const keyOf = (person: PersonId) => callerKey({ kind: "person", person, name: "" });

export async function isOwner(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	return (await ctx.get(OwnerAccess, { callerKey: keyOf(person) })).owner.value;
}

/** Whether only owners write in `session`, asked as the server. */
export async function ownersAlone(session: SessionId, ctx: Ctx<PiRoamPrincipal>): Promise<boolean> {
	const { persons } = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
	const others = await Promise.all(
		persons.value.map(async (person) => {
			if (await isOwner(person, ctx)) return false;
			const access = await ctx.get(SessionAccess, { session, callerKey: keyOf(person) });
			return access.answer.value?.ticks.includes("send") === true;
		}),
	);
	return !others.includes(true);
}
