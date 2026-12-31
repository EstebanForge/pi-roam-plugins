// What a press did, said for a moment at the top of the page, with the way back: the session it was pressed in may be off the
// page by then, so it stands beside all of it.

import { Button } from "@earendil-works/elanor-react";
import type { Context, MessageData } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	UndoIcon,
	useAction,
	useErrorText,
	useMessages,
	useMessageText,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import styles from "./done.module.css";
import { messages } from "./messages.ts";

/** What was done, in a word or two, and a hook that takes it back; it answers `undefined` while that can't be done. */
type Done = {
	readonly said: MessageData;
	readonly useUndo?: () => ((context: Context) => Promise<unknown>) | undefined;
};

/** How long it shows, unless it is pointed at (ms). */
const SHOWS = 7_000;

type Said = { readonly nth: number } & ({ readonly done: Done } | { readonly failed: unknown });
let said: Said | undefined;
let count = 0;
const listeners = new Set<() => void>();
const set = (next: Said | undefined) => {
	said = next;
	for (const listener of listeners) listener();
};

/** Says that something was done, or that it failed with nothing left on the page to say so. */
export const say = (what: { readonly done: Done } | { readonly failed: unknown }): void =>
	set({ nth: ++count, ...what });

/** Takes the last words away, as the same is tried again. */
export const hush = (): void => set(undefined);

export function SaysDone() {
	const now = useSyncExternalStore(
		(listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		() => said,
	);
	return now === undefined ? null : createPortal(<Notice key={now.nth} said={now} />, document.body);
}

function Notice({ said }: { readonly said: Said }) {
	const [stays, setStays] = useState(false);
	useEffect(() => {
		if (stays) return;
		const timer = setTimeout(() => set(undefined), SHOWS);
		return () => clearTimeout(timer);
	}, [stays]);
	return (
		<div className={styles.place}>
			<output
				className={styles.notice}
				data-replies-done=""
				onBlur={() => setStays(false)}
				onFocus={() => setStays(true)}
				onPointerEnter={(event) => setStays(event.pointerType === "mouse")}
				onPointerLeave={() => setStays(false)}
			>
				{"done" in said ? <Says done={said.done} /> : <Failed error={said.failed} />}
			</output>
		</div>
	);
}

function Failed({ error }: { readonly error: unknown }) {
	const words = useErrorText();
	return (
		<span className={styles.said}>
			<ErrorLine text={words(error)} />
		</span>
	);
}

const NO_UNDO = () => undefined;

function Says({ done: { said, useUndo = NO_UNDO } }: { readonly done: Done }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const undo = useUndo();
	const action = useAction(undefined);
	return (
		<>
			<span className={styles.said}>
				{action.error === undefined ? text(said) : <ErrorLine text={action.error} />}
			</span>
			{undo === undefined ? null : (
				<Button
					className={styles.undo}
					data-replies-done-undo=""
					hierarchy="tertiary"
					iconStart={<UndoIcon />}
					onClick={async () => {
						if ((await action.run(undo)).kind === "done") set(undefined);
					}}
					pending={action.pending}
				>
					{t("undo")}
				</Button>
			)}
		</>
	);
}
