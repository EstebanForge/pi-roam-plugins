// A drawing in the agent's answer: OpenUI's library over the block's text, and the person's presses sent as
// their message.
import { Button } from "@earendil-works/elanor-react";
import { type SessionId, type ThingId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { CheckIcon, ErrorLine, useAction, useHeld, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { ActionEvent, ParseResult } from "@openuidev/react-lang";
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useFilled } from "./filled.ts";
import { messages } from "./messages.ts";
import { BuiltinActionType, COPY, library, Picked, Renderer, SessionCards, ThemeProvider } from "./openui/library.js";
import { type Place, usePlaces } from "./places.ts";
import { SessionCard } from "./session-card.tsx";
import { choiceIn, fieldsOf, inPi, type Reply, replyIn, saidBy, webAddress } from "./source.ts";
import { DARK, LIGHT } from "./theme.ts";
import styles from "./visuals.module.css";

/** Every drawing on the page, each in its block. */
export function Drawings() {
	const places = usePlaces();
	const mode = useSyncExternalStore(followScheme, schemeNow);
	return places.map((place) => createPortal(<Drawing mode={mode} place={place} />, place.host, String(place.key)));
}

const NO_READ = [] as const;

const Drawing = memo(function Drawing({ mode, place }: { readonly mode: "light" | "dark"; readonly place: Place }) {
	const { block, code, conversation, session, writing, key: placeKey } = place;
	const { t } = useMessages(messages);
	const hold = useHeld(
		AgentConversation,
		session === undefined || conversation === ""
			? undefined
			: { session: session as SessionId, conversation: conversation as ConversationKey },
		NO_READ,
	);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(send);
	const links = useLinks();
	const [refused, setRefused] = useState(false);
	const [empty, setEmpty] = useState(false);
	const drawn = useRef<HTMLDivElement>(null);
	const parsed = useRef<ParseResult | null>(null);
	const now = useRef<Record<string, unknown>>({});
	const key = `${session}/${conversation}/${placeKey}/${code}`;
	const { start, nth, keep } = useFilled(key);
	// Nothing came of what was written: the block shows as it is.
	// biome-ignore lint/correctness/useExhaustiveDependencies: looked at again as the code changes.
	useLayoutEffect(() => {
		const nothing = drawn.current?.textContent === "" && drawn.current.querySelector("svg, input, textarea") === null;
		block.dataset.visualsVisual = !writing && (empty || nothing) ? "failed" : "drawn";
	}, [block, code, empty, writing]);
	// Folded once sent: at once here, and by the message in the conversation from then on.
	const [justSent, setJustSent] = useState<Reply>();
	const [justPicked, setJustPicked] = useState<string>();
	const [revising, setRevising] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the conversation's own word, once it is there, is the newer.
	useLayoutEffect(() => {
		setJustSent(undefined);
		setJustPicked(undefined);
	}, [place.reply, place.picked]);
	const reply = justSent ?? place.reply;
	const folded = reply !== undefined && !revising;
	const picked = justPicked ?? place.picked;
	const press = async (event: ActionEvent) => {
		if (event.type === BuiltinActionType.OpenUrl) {
			const there = inPi(event.params?.url);
			if (there !== undefined) {
				const workspace = there.workspace as WorkspaceId;
				const thing = there.thing as ThingId | undefined;
				// A session alone opens on its own page in Coding: from Home it would only be marked there.
				if (thing === undefined) links.open({ kind: "workspace", workspace }, { kind: "app", app: CodingApp });
				else links.open({ kind: "thing", workspace, thing });
				return;
			}
			const url = webAddress(event.params?.url);
			if (url !== undefined) window.open(url, "_blank", "noopener,noreferrer");
			return;
		}
		if (event.type === COPY) {
			await navigator.clipboard.writeText(String(event.params?.text ?? "")).catch(() => {});
			return;
		}
		if (event.type !== BuiltinActionType.ContinueConversation || action.pending) return;
		setRefused(send === undefined);
		if (send === undefined) return;
		const state = { ...parsed.current?.stateDeclarations, ...start, ...now.current, ...event.formState };
		const form = event.formName === undefined ? [] : fieldsOf(parsed.current?.root, event.formName, state);
		const text = saidBy(event.humanFriendlyMessage, form);
		const done = await action.run((ctx) =>
			send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx),
		);
		if (done.kind !== "done") return;
		if (event.formName !== undefined) setJustSent(replyIn(code, text));
		else setJustPicked((before) => choiceIn(code, text) ?? before);
		setRevising(false);
	};
	return (
		<div
			className={styles.drawing}
			data-visuals-drawing={writing ? "writing" : "done"}
			data-visuals-folded={folded ? "" : undefined}
			ref={drawn}
		>
			<SessionCards value={SessionCard}>
				<Picked value={revising ? undefined : picked}>
					<ThemeProvider darkTheme={DARK} lightTheme={LIGHT} mode={mode}>
						<Renderer
							key={nth}
							isStreaming={writing}
							library={library}
							onAction={press}
							// What it couldn't draw it leaves out; with nothing left the source shows.
							onError={() => {}}
							onParseResult={(result: ParseResult | null) => {
								parsed.current = result;
								setEmpty(result?.root == null);
							}}
							// While it is written it is another drawing with every line.
							onStateUpdate={(state) => {
								now.current = state;
								if (!writing) keep(state);
							}}
							response={code}
							{...(start === undefined ? {} : { initialState: start })}
						/>
					</ThemeProvider>
				</Picked>
			</SessionCards>
			{folded ? <Sent reply={reply} revise={() => setRevising(true)} /> : null}
			{revising || (picked !== undefined && !folded) ? (
				<div className={styles.keep}>
					<Button hierarchy="tertiary" onClick={() => setRevising(!revising)}>
						{t(revising ? "keepSent" : "revise")}
					</Button>
				</div>
			) : null}
			<ErrorLine text={refused ? t("cannotSend") : action.error} />
		</div>
	);
});

/** What a form was sent with, in its place. */
function Sent({ reply, revise }: { readonly reply: Reply; readonly revise: () => void }) {
	const { t } = useMessages(messages);
	return (
		<section aria-label={t("sent")} className={styles.sent} data-visuals-sent="">
			<header>
				<CheckIcon />
				<strong>{reply.said}</strong>
				<Button onClick={revise} hierarchy="tertiary">
					{t("revise")}
				</Button>
			</header>
			{reply.fields.length === 0 ? null : (
				<dl>
					{reply.fields.map(([name, value]) => (
						<div key={name}>
							<dt>{name}</dt>
							<dd>{value}</dd>
						</div>
					))}
				</dl>
			)}
		</section>
	);
}

const dark = () => matchMedia("(prefers-color-scheme: dark)");

/** The page's light or dark: the person's theme, else the device's. */
function schemeNow(): "light" | "dark" {
	const chosen = document.documentElement.dataset.colorScheme;
	return chosen === "dark" || (chosen !== "light" && dark().matches) ? "dark" : "light";
}

function followScheme(changed: () => void): () => void {
	const device = dark();
	device.addEventListener("change", changed);
	const root = new MutationObserver(changed);
	root.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-scheme"] });
	return () => {
		device.removeEventListener("change", changed);
		root.disconnect();
	};
}
