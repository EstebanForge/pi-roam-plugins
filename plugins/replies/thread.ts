// Where a session stands beside what was said in it, for the model that suggests what to do with it next: its name, and
// what other plugins say of it (`contract.server.ts`).
import {
	type Ctx,
	type PiRoamPrincipal,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { SessionLines } from "./contract.server.ts";

/** How long all of it may take (ms): replies come late else. */
const PATIENCE = 4_000;

/** Where `session` stands, a line for each thing known, asked as the server. What fails or takes long is left out. */
export async function standingOf(
	session: SessionId,
	known: readonly SessionLines[],
	server: Ctx<PiRoamPrincipal>,
): Promise<string[]> {
	const late = Promise.withResolvers<readonly string[]>();
	const timer = setTimeout(() => late.resolve([]), PATIENCE);
	const named = async () => {
		const place = await server.get(Workspace, { workspace: session as string as WorkspaceId });
		return [`This session is called "${(await until(place.info, () => true, server)).name}".`];
	};
	try {
		const asked = [named(), ...known.map(async (one) => one.lines(session, server))];
		return (await Promise.all(asked.map((lines) => Promise.race([lines.catch(() => []), late.promise])))).flat();
	} finally {
		clearTimeout(timer);
	}
}
