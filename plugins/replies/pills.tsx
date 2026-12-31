// The next steps above the message box, in one row. Words: a press sends them as the pill says them, a hold writes them
// into the box to edit, and so does a mouse's press on the arrow, a pencil while the mouse is on it. An action, with its
// own icon and no arrow: a press does it, and there is nothing to edit.
import { Chip } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT, type Context, type SessionId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type Access,
	ArrowUpwardIcon,
	Components,
	EditIcon,
	useAction,
	useComponent,
	useHeld,
	useMessages,
	useMessageText,
	useRegistry,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { FileLinks } from "@earendil-works/pi-roam/v1/web/files";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type MouseEvent, type TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { focusAboveKeyboard } from "./above-keyboard.ts";
import { useArchive } from "./archive.tsx";
import { Fitting, MyChoice, Replies, type Step, type Suggested } from "./contract.ts";
import type { Asks, PillAction, Stuck, Where } from "./contract.web.ts";
import { hush, say } from "./done.tsx";
import { ARCHIVE, PASTE } from "./ids.ts";
import { KeyMark } from "./mark.tsx";
import { messages } from "./messages.ts";
import { useTakesNextSteps } from "./next-steps.ts";
import { Box, useCopied } from "./paste.tsx";
import styles from "./pills.module.css";

type Writes = Pick<ComposerButtonProps, "insert" | "focus">;

export function ReplyPills({ where, insert, focus }: ComposerButtonProps) {
	const { session, conversation } = where;
	// A new session's composer: nothing was answered yet.
	if (session === undefined || conversation === undefined) return null;
	return (
		<Box.Provider value={focus}>
			<Suggestions conversation={conversation} focus={focus} insert={insert} session={session} />
		</Box.Provider>
	);
}

const READ = ["suggested", "stepsOf"] as const;
const NO_READ = [] as const;
const OFF = ["off"] as const;

function Suggestions({
	session,
	conversation,
	...writes
}: Writes & { readonly session: SessionId; readonly conversation: ConversationKey }) {
	// The composer's own hold of the conversation, for its Send.
	const feed = useHeld(AgentConversation, { session, conversation }, NO_READ);
	// Until it is known nothing shows: pills that are off would flash.
	const mine = useHeld(MyChoice, {}, OFF);
	const off = mine.kind === "ready" && mine.held.data.off.includes(session);
	const on = mine.kind === "ready" && !off;
	const hold = useHeld(Replies, on ? { session, conversation } : undefined, READ);
	const { suggested = null, stepsOf } = hold.kind === "ready" ? hold.held.data : {};
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	useTakesNextSteps(session, conversation, send === undefined ? undefined : off ? "off" : stepsOf);
	if (!suggested || send === undefined) return <PasteRow conversation={conversation} session={session} />;
	return (
		<Pills
			conversation={conversation}
			key={suggested.answer}
			send={send}
			session={session}
			suggested={suggested}
			{...writes}
		/>
	);
}

function Pills({
	session,
	conversation,
	suggested,
	send,
	insert,
	focus,
}: Writes & {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly suggested: Suggested;
	readonly send: Access<typeof AgentConversation, "send">;
}) {
	const { steps, key: words } = suggested;
	const { t } = useMessages(messages);
	const action = useAction(send);
	const doing = useAction();
	// The action that couldn't be done: what the agent is asked stands in its place, as it would only fail again.
	const [held, setHeld] = useState<Stuck & { readonly id: string }>();
	const text = useMessageText();
	const [sent, setSent] = useState(false);
	const actions = useRegistry(Components);
	const fitting = useFitting(
		session,
		steps.some(({ kind }) => kind === "do"),
	);
	const row = useRef<HTMLDivElement>(null);
	const focusByTouch = () => {
		if (row.current !== null) focusAboveKeyboard(row.current);
	};
	const submit = async (reply: string) => {
		const done = await action.run((ctx) =>
			send.submit({ parts: [reply], whenBusy: "steer", requestId: uuidv7() }, ctx),
		);
		if (done.kind === "done") setSent(true);
		else if (done.kind === "failed") say({ failed: done.error });
	};
	const mark = words === null ? null : <KeyMark conversation={conversation} words={words} />;
	const shown = steps.flatMap((step): Step[] => {
		if (step.kind === "say") return [step];
		// Archive stands for the last step, whichever plugin has it now.
		const action = step.action === ARCHIVE ? (fitting.ending ?? ARCHIVE) : step.action;
		return fitting.ids?.includes(action) && actions?.has(action) ? [{ ...step, action }] : [];
	});
	// Paste is first wherever it can be done: the page alone knows, so no model offers it.
	const all: readonly Step[] = actions?.has(PASTE) ? [{ kind: "do", action: PASTE }, ...shown] : shown;
	const { settled, tell } = useSettled(all.filter(({ kind }) => kind === "do").length);
	if (sent) return <PasteRow conversation={conversation} session={session} />;
	// Not one after the other: the row would move under the finger.
	if (shown.length === 0 || fitting.ids === undefined)
		return (
			<>
				{mark}
				<PasteRow conversation={conversation} session={session} />
			</>
		);
	return (
		<div className={styles.replies} data-replies="" ref={row}>
			{mark}
			<FileLinks session={session}>
				<fieldset
					aria-label={t("suggested")}
					className={styles.pills}
					data-waits={settled ? undefined : ""}
					disabled={action.pending || doing.pending}
					// A mouse's wheel turns only up and down.
					onWheel={(event) => {
						if (event.deltaX === 0) event.currentTarget.scrollLeft += event.deltaY;
					}}
				>
					{all.map((step) =>
						step.kind === "say" ? (
							<Pill
								focus={focus}
								focusByTouch={focusByTouch}
								key={`say ${step.text}`}
								reply={step.text}
								send={() => submit(step.text)}
								write={() => insert(step.text)}
							/>
						) : held?.id === step.action ? (
							<Pill
								focus={focus}
								focusByTouch={focusByTouch}
								key={`fix ${step.action}`}
								reply={text(held.ask)}
								send={() => submit(text(held.ask))}
								stuck={text(held.stuck)}
								write={() => insert(text(held.ask))}
							/>
						) : (
							<Offered id={step.action} key={`do ${step.action}`}>
								{(action) => (
									<ActionPill
										action={action}
										doing={doing}
										onKnown={tell}
										onStuck={setHeld}
										stillFits={fitting.look}
										where={{ session, conversation, of: step.of }}
									/>
								)}
							</Offered>
						),
					)}
				</fieldset>
			</FileLinks>
		</div>
	);
}

/** The row with Paste alone, where there is nothing else to offer. */
function PasteRow({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const doing = useAction();
	if (!useCopied()) return null;
	return (
		<div className={styles.replies} data-replies="">
			<fieldset aria-label={t("suggested")} className={styles.pills}>
				<Offered id={PASTE}>
					{(action) => (
						<ActionPill
							action={action}
							doing={doing}
							onKnown={nothing}
							onStuck={nothing}
							stillFits={fitsAlone}
							where={{ session, conversation }}
						/>
					)}
				</Offered>
			</fieldset>
		</div>
	);
}
const nothing = () => {};
const fitsAlone = async () => [PASTE];

/**
 * The actions that may be done in `session` now, looked at as the row comes, as the person comes back to the page, and
 * by `look`, at a press. `ids` is `undefined` until it is known, `wanted: false`: there is none to know of; `ending`:
 * the one that ends the session.
 */
function useFitting(session: SessionId, wanted: boolean) {
	const hold = useHeld(Fitting, wanted ? { session } : undefined, NO_READ);
	const now = hold.kind === "ready" ? hold.held.plain.now : undefined;
	const [ids, setIds] = useState<readonly string[] | undefined>(wanted ? undefined : []);
	const [ending, setEnding] = useState<string>();
	const look = useCallback(
		async (context: Context = BACKGROUND_CONTEXT): Promise<readonly string[]> => {
			const found = now === undefined ? [] : await now({}, context);
			const fit = found.map(({ id }) => id);
			setIds(fit);
			setEnding(found.find(({ ends }) => ends)?.id);
			return fit;
		},
		[now],
	);
	useEffect(() => {
		if (now === undefined) return;
		const again = () => {
			if (document.visibilityState === "visible") look().catch(() => setIds([]));
		};
		again();
		document.addEventListener("visibilitychange", again);
		return () => document.removeEventListener("visibilitychange", again);
	}, [now, look]);
	return { ids, ending, look };
}

/** The action `id`, from whichever plugin offers it. */
function Offered({ id, children }: Asks & { readonly id: string }) {
	const Offers = useComponent<Asks>(useMemo(() => ({ name: id }), [id]));
	return Offers === undefined ? null : <Offers>{children}</Offers>;
}

/** How long the row waits to know whether all its actions can be done (ms). */
const PATIENCE = 1_500;

/** Whether the row may show: once every action in it is known to be there or not, or after a while. */
function useSettled(count: number) {
	const [known, setKnown] = useState<ReadonlySet<string>>(new Set());
	const [late, setLate] = useState(false);
	const wanted = count > 0;
	useEffect(() => {
		if (!wanted) return;
		const timer = setTimeout(() => setLate(true), PATIENCE);
		return () => clearTimeout(timer);
	}, [wanted]);
	const tell = useCallback((id: string) => setKnown((now) => (now.has(id) ? now : new Set([...now, id]))), []);
	return { settled: late || known.size >= count, tell };
}

function ActionPill({
	action: { id, title, icon: Icon, use: useIt, archives },
	doing,
	where,
	stillFits,
	onKnown,
	onStuck,
}: {
	readonly action: PillAction;
	/** The row's: one at a time, and it says what failed. */
	readonly doing: ReturnType<typeof useAction>;
	readonly where: Where;
	readonly stillFits: (context: Context) => Promise<readonly string[]>;
	readonly onKnown: (id: string) => void;
	readonly onStuck: (stuck: Stuck & { readonly id: string }) => void;
}) {
	const text = useMessageText();
	const does = useIt(where);
	// One that ends with the session in the Archive: only for whoever may put it there.
	const archive = useArchive(archives === undefined ? undefined : where.session);
	const press = archives && typeof archive !== "function" ? archive : does;
	// Done once it goes: the same again is no next step.
	const [spent, setSpent] = useState(false);
	const there = useRef(true);
	const waits = press === "wait";
	const can = !waits && press !== undefined;
	const could = useRef(false);
	useEffect(() => {
		if (!waits) onKnown(id);
	}, [waits, onKnown, id]);
	// Done elsewhere, such as in the plugin's own panel: another may have its place now, as Archive has a last step's.
	useEffect(() => {
		if (could.current && !can) stillFits(BACKGROUND_CONTEXT).catch(() => {});
		could.current = can;
	}, [can, stillFits]);
	useEffect(() => {
		there.current = true;
		return () => {
			there.current = false;
		};
	}, []);
	if (press === undefined || press === "wait" || spent) return null;
	const look = (
		<>
			<span className={styles.sign}>
				<Icon />
			</span>
			<Chip.Label>{text(press.title ?? title)}</Chip.Label>
		</>
	);
	if ("href" in press)
		return (
			<Chip.Root
				className={styles.pill}
				data-replies-action={id}
				render={
					<a href={press.href} rel="noreferrer" target="_blank">
						{look}
					</a>
				}
				variant="soft"
			>
				{look}
			</Chip.Root>
		);
	// Paste acts within the press: a phone raises its keyboard only for a focus made then.
	const run = () =>
		id === PASTE
			? press.run(BACKGROUND_CONTEXT)
			: doing.run(async (context) => {
					hush();
					// It goes by itself where it no longer fits.
					if (!(await stillFits(context)).includes(id)) return;
					try {
						const done = await press.run(context);
						if (done === undefined) return;
						if ("stuck" in done) return onStuck({ ...done, id });
						say({ done: typeof archive === "function" ? await archive(done.said, context) : done });
						if (there.current) setSpent(true);
					} catch (error) {
						// In the page's bar: a line of its own here would move the row away from what stands beside it.
						say({ failed: error });
					}
				});
	return (
		<Chip.Root
			className={styles.pill}
			data-replies-action={id}
			render={<button disabled={doing.pending} onClick={() => void run()} type="button" />}
			variant="soft"
		>
			{look}
		</Chip.Root>
	);
}

function Pill({
	reply,
	stuck,
	send,
	write,
	focus,
	focusByTouch,
}: {
	readonly reply: string;
	/** What the reply is to fix: the pill says that, and Fix it, in place of the reply. */
	readonly stuck?: string;
	readonly send: () => void;
	/** Writes the reply into the box, which leaves the focus where it is. */
	readonly write: () => void;
	readonly focus: () => void;
	/** As `focus`, and the box stands above the on-screen keyboard. */
	readonly focusByTouch: () => void;
}) {
	const { t } = useMessages(messages);
	// Only a mouse: a finger has no hover to show the pencil first, so its tap on the arrow sends.
	const [onArrow, setOnArrow] = useState(false);
	const edit = () => {
		write();
		focus();
	};
	const { held, ...hold } = useHold({
		press: onArrow ? edit : send,
		hold: write,
		letGo: focus,
		liftOff: focusByTouch,
	});
	return (
		<Chip.Root
			className={styles.pill}
			data-held={held ? "" : undefined}
			data-replies-reply=""
			render={<button title={t("hint")} type="button" {...hold} />}
			variant="soft"
		>
			{stuck === undefined ? (
				<>
					<span
						className={styles.arrow}
						data-replies-reply-arrow={onArrow ? "edit" : "send"}
						onPointerEnter={(event) => setOnArrow(event.pointerType === "mouse")}
						onPointerLeave={() => setOnArrow(false)}
						title={onArrow ? t("edit") : undefined}
					>
						{onArrow ? <EditIcon /> : <ArrowUpwardIcon />}
					</span>
					<Chip.Label>{reply}</Chip.Label>
				</>
			) : (
				<>
					<span className={styles.stuck}>
						<WarningIcon />
					</span>
					<Chip.Label>{stuck}</Chip.Label>
					<span className={styles.fix}>{t("fix")}</span>
				</>
			)}
		</Chip.Root>
	);
}

/** How long a press rests on a pill before it is a hold, and how far a finger may stray: farther is a scroll. */
const HOLD_MS = 400;
const STRAY = 10;

/**
 * A button's presses, a mouse's or a finger's: `press` for a short one (a key's too); `hold` as soon as one rested long
 * enough, `letGo` as that mouse press lifts and `liftOff` as that finger does. The box takes the focus only then: iOS raises the keyboard only for a focus made
 * while a touch ends.
 */
function useHold(on: {
	readonly press: () => void;
	readonly hold: () => void;
	readonly letGo: () => void;
	readonly liftOff: () => void;
}) {
	const [held, setHeld] = useState(false);
	// Read as they happen, not as last drawn: a release can come before the hold is drawn.
	const latest = useRef(on);
	latest.current = on;
	const isHeld = useRef(false);
	const from = useRef<{ readonly x: number; readonly y: number }>(undefined);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	/** A mouse's hold ended on the button: the click that follows it is no press. */
	const heldClick = useRef(false);
	useEffect(() => () => clearTimeout(timer.current), []);
	const start = () => {
		clearTimeout(timer.current);
		heldClick.current = false;
		timer.current = setTimeout(() => {
			isHeld.current = true;
			setHeld(true);
			navigator.vibrate?.(10);
			latest.current.hold();
		}, HOLD_MS);
	};
	/** Ends the press; whether it was a hold. */
	const end = (): boolean => {
		clearTimeout(timer.current);
		const was = isHeld.current;
		isHeld.current = false;
		setHeld(false);
		return was;
	};
	return {
		held,
		onClick: () => {
			if (heldClick.current) heldClick.current = false;
			else latest.current.press();
		},
		onMouseDown: (event: MouseEvent) => {
			if (event.button === 0) start();
		},
		onMouseUp: () => {
			heldClick.current = end();
			if (heldClick.current) latest.current.letGo();
		},
		onMouseLeave: () => {
			if (end()) latest.current.letGo();
		},
		// A phone's own long press (a menu, a selection) would take the touch away.
		onContextMenu: (event: MouseEvent) => {
			if (from.current !== undefined) event.preventDefault();
		},
		onTouchStart: (event: TouchEvent) => {
			end();
			const touch = event.touches[0];
			if (touch === undefined || event.touches.length > 1) return;
			from.current = { x: touch.clientX, y: touch.clientY };
			start();
		},
		onTouchMove: (event: TouchEvent) => {
			const touch = event.touches[0];
			const at = from.current;
			if (touch === undefined || at === undefined || isHeld.current) return;
			if (Math.hypot(touch.clientX - at.x, touch.clientY - at.y) > STRAY) end();
		},
		onTouchEnd: (event: TouchEvent) => {
			// No click after a hold: that would send.
			if (end()) {
				event.preventDefault();
				latest.current.liftOff();
			}
			from.current = undefined;
		},
		onTouchCancel: () => {
			end();
			from.current = undefined;
		},
	};
}
