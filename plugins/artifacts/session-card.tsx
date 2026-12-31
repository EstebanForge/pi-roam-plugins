// A session named in an answer, as a card that opens it: its mark, its name, and one line that says how it is now, by Pi
// and not by the answer, which grows old.
import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ChevronRightIcon, useLinks, useMessages, useSelection } from "@earendil-works/pi-roam/v1/web";
import { markOf, reasonOf, SessionMark } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { messages } from "./messages.ts";
import type { SessionCardProps } from "./openui/library.js";
import { artifactsPlugin } from "./plugin.ts";
import styles from "./session-card.module.css";
import { AwakeSessions } from "./sessions.ts";
import { inPi } from "./source.ts";

const HERE = { workspace: PI_WORKSPACE, screen: artifactsPlugin.id("awake") };
/** An id in full: while it is written, what is there of it is nobody's. */
const WHOLE = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

export function SessionCard({ name, place, note, writing }: SessionCardProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const awake = useSelection(AwakeSessions, HERE);
	// Only one that comes while the answer is written comes in; in a chat that is opened it is there.
	const [comes] = useState(writing);
	const there = inPi(place) ?? inPi(`pi:${place}`);
	const session = there !== undefined && WHOLE.test(there.workspace) ? there.workspace : undefined;
	const row = awake.kind === "ready" ? awake.rows.find((each) => each.row === session) : undefined;
	const mark = row === undefined ? "idle" : markOf(row);
	const now =
		row?.attention === "needs-you" ? "needs" : mark === "idle" ? "rests" : mark === "unread" ? "answered" : mark;
	const workspace = session as WorkspaceId;
	const href =
		session === undefined
			? undefined
			: there?.thing === undefined
				? // On its own page: from Home it would only be marked there.
					links.href({ kind: "workspace", workspace }, { kind: "app", app: CodingApp })
				: links.href({ kind: "thing", workspace, thing: there.thing as ThingId });
	return (
		<a
			className={styles.card}
			data-visuals-comes={comes ? "" : undefined}
			data-visuals-session-card={now}
			href={href}
		>
			<span className={styles.face}>
				{session === undefined ? null : <SessionMark reason={row && reasonOf(row)} status={mark} />}
			</span>
			<span className={styles.words}>
				<span className={styles.name}>{name}</span>
				{now === "rests" && !note ? null : (
					<span className={styles.line}>
						{now === "rests" ? null : <span className={styles.now}>{t(now)}</span>}
						{now === "rests" || !note ? null : " · "}
						{note}
					</span>
				)}
			</span>
			<ChevronRightIcon />
		</a>
	);
}
