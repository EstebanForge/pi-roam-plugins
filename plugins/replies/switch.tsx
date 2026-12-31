// The replies' switch in a conversation's own menu, the one of its row in Coding's sidebar. Pi takes only an entry with
// fixed words there, asked for as the menu opens, so it is two entries of the same words, of which the one that applies
// shows, its icon a switch as it stands.
import { type SessionId, sessionOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { RailAction, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { useLayoutEffect } from "react";
import { MyChoice } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./pills.module.css";
import { repliesPlugin } from "./plugin.ts";

type Choice = {
	readonly off: readonly SessionId[];
	readonly set: Extract<ReturnType<typeof useMyChoice>, { kind: "ready" }>["held"]["plain"]["set"];
};
/** What the person has chosen, for the menu; `undefined` until it is known. */
let choice: Choice | undefined;

const OFF = ["off"] as const;
const useMyChoice = () => useHeld(MyChoice, {}, OFF);

/** Keeps the person's choice known for the page's life. */
export function KeepsChoice() {
	const mine = useMyChoice();
	const off = mine.kind === "ready" ? mine.held.data.off : undefined;
	const plain = mine.kind === "ready" ? mine.held.plain : undefined;
	useLayoutEffect(() => {
		choice = off && plain && { off, set: plain.set };
		return () => {
			choice = undefined;
		};
	}, [off, plain]);
	return null;
}

const sessionIn = (row: RailRow): SessionId | undefined =>
	row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name ? sessionOf(row.workspace) : undefined;

/** The entry of a conversation where the replies are on (`now`), or off: a press turns them the other way. */
const entry = (now: boolean): RailAction => ({
	id: repliesPlugin.id(now ? "turn-off" : "turn-on"),
	title: messages.message("suggested"),
	// Where a plugin's usually go: between Share and Settings.
	order: 75,
	icon: now ? SwitchOn : SwitchOff,
	appliesTo: (row) => {
		const session = sessionIn(row);
		return session !== undefined && choice !== undefined && !choice.off.includes(session) === now;
	},
	run: async (row, ctx) => {
		const session = sessionIn(row);
		if (session !== undefined) await choice?.set({ session, on: !now }, ctx);
	},
});

export const SWITCH: readonly RailAction[] = [entry(true), entry(false)];

// Google Material Symbols, Apache-2.0 ("toggle_on", "toggle_off"), which Pi Roam doesn't offer plugins.
const TRACK =
	"M288-240q-100 0-170-70T48-480q0-100 70-170t170-70h384q100 0 170 70t70 170q0 100-70 170t-170 70H288Zm0-72h384q70 0 119-49t49-119q0-70-49-119t-119-49H288q-70 0-119 49t-49 119q0 70 49 119t119 49Z";
const KNOB = "m0-48q50 0 85-35t35-85q0-50-35-85t-85-35q-50 0-85 35t-35 85q0 50 35 85t85 35Z";

function SwitchOn() {
	const { t } = useMessages(messages);
	return (
		<svg
			aria-label={t("on")}
			className={styles.on}
			fill="currentColor"
			height={20}
			role="img"
			viewBox="0 -960 960 960"
			width={20}
		>
			<path d={`${TRACK}M672-312${KNOB}`} />
		</svg>
	);
}

function SwitchOff() {
	const { t } = useMessages(messages);
	return (
		<svg aria-label={t("off")} fill="currentColor" height={20} role="img" viewBox="0 -960 960 960" width={20}>
			<path d={`${TRACK}M288-312${KNOB}`} />
		</svg>
	);
}
