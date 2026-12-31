// The pictures and films an answer shows (`shown-places.ts`), side by side, each large in Pi's own viewer at a press. They
// come through Pi's Files, asked as whoever looks: what they may not open there isn't shown here either. A film is its first
// picture until it is pressed, plays in its place without a sound, and is large at a second press. What isn't there says why
// in one quiet line.
import { ImageViewer, type ImageViewerItem } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { messageOf, useAction, useHeld, useMessages, useSheet } from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	type CSSProperties,
	type FocusEvent,
	memo,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { messages } from "./messages.ts";
import { keepEnds } from "./places.ts";
import styles from "./shown.module.css";
import { fullPathOf, type Line, type Reason, reasonOf, refused } from "./shown.ts";
import { type ShownPlace, useShownPlaces } from "./shown-places.ts";

type Size = { readonly width: number; readonly height: number };
type State = { readonly src: string } | { readonly why: Reason };
type Item = ImageViewerItem & { readonly line: Line };

const NOTHING = [] as const;
const SHEET = "shown";
/** A phone's, where a picture's own shape isn't known yet: as high as one gets, so what is below stays where it is. */
const PHONE: Size = { width: 9, height: 19.5 };
/** The first picture of a film: Safari on a phone draws none before it is told of a moment in it. */
const FIRST = "#t=0.001";
/** The sizes this page has seen: one that comes back into the chat has its room at once. */
const sizes = new Map<string, Size>();

/** All on the page, each in its paragraph. */
export function Shows() {
	return useShownPlaces().map((place) => createPortal(<Shown place={place} />, place.host, String(place.key)));
}

const Shown = memo(function Shown({ place }: { readonly place: ShownPlace }) {
	const { paragraph, lines, growing } = place;
	const { t } = useMessages(messages);
	const states = useFiles(place);
	const [sized, setSized] = useState<Readonly<Record<string, Size>>>({});
	const [broken, setBroken] = useState<readonly string[]>([]);
	const sheet = useSheet();
	const [handle] = useState(() => ImageViewer.createHandle<Item>());
	const all = lines.map((line) => {
		const state = states[line.path];
		const why: Reason | undefined = broken.includes(line.path)
			? "unshown"
			: state !== undefined && "why" in state
				? state.why
				: undefined;
		const src = state !== undefined && "src" in state ? state.src : undefined;
		const size = sized[line.path] ?? sizes.get(sizeKey(place, line.path));
		return { line, why, src, size, name: line.said === "" ? line.path.replace(/^.*[/\\]/, "") : line.said };
	});
	const there = all.filter(({ why }) => why === undefined);
	const missing = all.flatMap(({ line, why, name }) => (why === undefined ? [] : [{ line, why, name }]));
	// The words stand until there is something in their place. They stay, with why, where Pi can still open the file by them.
	const opens = missing.length === lines.length && missing.some(({ why }) => why === "large" || why === "unshown");
	const stands = growing ? "coming" : opens ? "missing" : "there";
	useLayoutEffect(() => {
		paragraph.dataset.visualsShown = stands;
	}, [paragraph, stands]);
	const has = (path: string, size: Size) => {
		keepEnds([paragraph]);
		sizes.set(sizeKey(place, path), size);
		setSized((now) => ({ ...now, [path]: size }));
	};
	const fails = (path: string) => {
		keepEnds([paragraph]);
		setBroken((now) => [...now, path]);
	};
	const items = there.flatMap(({ line, src, size, name }): Item[] =>
		src === undefined || size === undefined ? [] : [{ src, ...size, alt: name, line }],
	);
	// The viewer knows its pictures by the array.
	const key = JSON.stringify(items);
	// biome-ignore lint/correctness/useExhaustiveDependencies: by what is in it.
	const gallery = useMemo(() => items, [key]);
	if (stands === "missing") {
		const whys = [...new Set(missing.map(({ why }) => t(why)))];
		return <span className={styles.why}>{` · ${whys.join(", ")}`}</span>;
	}
	return (
		<>
			{there.length === 0 ? null : (
				<span
					className={styles.row}
					data-many={there.length > 3 ? "" : undefined}
					data-one={there.length === 1 ? "" : undefined}
				>
					{there.map(({ line, src, size, name }, nth) => {
						const index = gallery.findIndex((item) => item.line === line);
						const shared = {
							name,
							eager: growing,
							src,
							has: (now: Size) => has(line.path, now),
							fails: () => fails(line.path),
							opens: { handle, pictures: gallery, index: Math.max(0, index), disabled: index < 0 },
						};
						const { width, height } = size ?? PHONE;
						return (
							// biome-ignore lint/suspicious/noArrayIndexKey: the lines of an answer stay in their order.
							<span className={styles.one} key={nth} style={{ "--shape": width / height } as CSSProperties}>
								{line.kind === "film" ? <Film {...shared} /> : <Picture {...shared} />}
								{line.said === "" ? null : (
									<span aria-hidden="true" className={styles.said}>
										{line.said}
									</span>
								)}
							</span>
						);
					})}
				</span>
			)}
			{missing.map(({ why, name, line }) => (
				<span className={styles.lost} key={line.path} title={line.path}>
					{`${name} · ${t(why)}`}
				</span>
			))}
			<ImageViewer.Root
				handle={handle}
				onOpenChange={(open) => (open ? sheet.open(SHEET) : sheet.close())}
				open={sheet.isOpen(SHEET)}
			>
				<ImageViewer.Popup data-visuals-shown-viewer="" label={(index) => gallery[index]?.alt ?? ""}>
					<ImageViewer.Picture
						renderItem={({ src, line, alt }: Item) =>
							line.kind === "film" ? <LargeFilm name={alt} src={src} /> : undefined
						}
					/>
					<ImageViewer.Count>{(index) => gallery[index]?.line.said ?? null}</ImageViewer.Count>
					<ImageViewer.Close aria-label={t("close")} />
					<ImageViewer.Previous aria-label={t("picPrevious")} />
					<ImageViewer.Next aria-label={t("picNext")} />
				</ImageViewer.Popup>
			</ImageViewer.Root>
		</>
	);
});

const sizeKey = ({ conversation }: ShownPlace, path: string) => `${conversation} ${path}`;

/** What Files says of each file of `place`, by its path as written; none while it is asked. */
function useFiles({ session, conversation, lines, paragraph }: ShownPlace): Readonly<Record<string, State>> {
	const workspace = session as SessionId;
	const where = useConversationLocation(workspace, conversation as ConversationKey);
	const at = where.kind === "ready" ? where.chosen : undefined;
	const hold = useHeld(Files, at == null ? undefined : { workspace, machine: at.machine }, NOTHING);
	const machines = useMachines(workspace);
	// Asked again once a machine that was away is back.
	const away =
		machines.kind === "ready" &&
		machines.rows.find(({ machine }) => machine === at?.machine)?.status === "unavailable";
	const files = hold.kind === "ready" ? hold.held : undefined;
	const { overlap } = useAction(files);
	const [states, setStates] = useState<Readonly<Record<string, State>>>({});
	const known = useRef(states);
	known.current = states;
	const folder = at?.folder;
	const paths = JSON.stringify(lines);
	const nowhere: Reason | undefined =
		at === null || hold.kind === "failed" || where.kind === "failed"
			? "away"
			: hold.kind === "unavailable" || where.kind === "unavailable"
				? "denied"
				: undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: `away` asks again; the lines by what is in them.
	useEffect(() => {
		let asked = true;
		const say = (path: string, state: State) => {
			if (!asked) return;
			keepEnds([paragraph]);
			setStates((now) => ({ ...now, [path]: state }));
		};
		for (const { path, kind } of lines) {
			const state = known.current[path];
			if (state !== undefined && "src" in state) continue;
			if (nowhere !== undefined) say(path, { why: nowhere });
			if (files === undefined || folder === undefined) continue;
			const full = fullPathOf(path, folder);
			if (full === undefined) say(path, { why: "unshown" });
			else
				void overlap(async (ctx): Promise<State> => {
					try {
						const found = await files.plain.info({ path: full }, ctx);
						const why = refused(kind, found);
						if (why !== undefined) return { why };
						// For a day: a film is read in pieces as it plays.
						return { src: (await files.plain.download({ path: found.path, lasts: "day" }, ctx)).url };
					} catch (error) {
						return { why: reasonOf(messageOf(error)?.key) };
					}
				}).then((said) => {
					if (said.kind === "done") say(path, said.value);
				});
		}
		return () => {
			asked = false;
		};
	}, [files, overlap, folder, paths, nowhere, away, paragraph]);
	return states;
}

type Tile = {
	readonly name: string;
	readonly src: string | undefined;
	/** Its answer is still written: loaded though it isn't seen yet. */
	readonly eager: boolean;
	readonly has: (size: Size) => void;
	readonly fails: () => void;
	readonly opens: {
		readonly handle: ReturnType<typeof ImageViewer.createHandle<Item>>;
		readonly pictures: readonly Item[];
		readonly index: number;
		readonly disabled: boolean;
	};
};

/**
 * Only the keyboard leaves the focus on a picture: a finger's would have the chat show what stands under the answer, which
 * moves it, and that when the viewer closes.
 */
const passesFocus = ({ currentTarget }: FocusEvent<HTMLElement>): void => {
	if (!currentTarget.matches(":focus-visible")) currentTarget.blur();
};

function Picture({ name, src, eager, has, fails, opens }: Tile) {
	return (
		<ImageViewer.Trigger
			aria-label={name}
			className={styles.shot}
			data-visuals-shot={opens.disabled ? "loading" : ""}
			onFocus={passesFocus}
			{...opens}
		>
			{src === undefined ? null : (
				<img
					alt=""
					decoding="async"
					loading={eager ? "eager" : "lazy"}
					onError={fails}
					onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => has({ width, height })}
					src={src}
				/>
			)}
		</ImageViewer.Trigger>
	);
}

function Film({ name, src, has, fails, opens }: Tile) {
	const { t } = useMessages(messages);
	const film = useRef<HTMLVideoElement>(null);
	const [plays, setPlays] = useState(false);
	useEffect(() => {
		const at = film.current;
		if (!plays || at === null) return;
		const seen = new IntersectionObserver(([entry]) => {
			if (entry?.isIntersecting === false) at.pause();
			// One cut short by the next pause is no failure.
			else void at.play().catch(() => undefined);
		});
		seen.observe(at);
		return () => {
			seen.disconnect();
			at.pause();
			at.currentTime = 0;
		};
	}, [plays]);
	return (
		<ImageViewer.Trigger
			aria-label={t(plays ? "larger" : "play", name)}
			className={styles.shot}
			data-visuals-film={plays ? "playing" : "still"}
			data-visuals-shot={opens.disabled ? "loading" : ""}
			onFocus={passesFocus}
			{...opens}
			onClick={(event) => {
				if (plays) return setPlays(false);
				// Elanor's own press opens the viewer; Base UI, which it is made of, lets it be held back.
				(event as typeof event & { preventBaseUIHandler(): void }).preventBaseUIHandler();
				setPlays(true);
			}}
		>
			{src === undefined ? null : (
				<video
					muted
					onEnded={() => setPlays(false)}
					onError={fails}
					onLoadedMetadata={({ currentTarget: { videoWidth: width, videoHeight: height } }) =>
						has({ width, height })
					}
					playsInline
					preload="metadata"
					ref={film}
					src={src + FIRST}
				/>
			)}
			{plays || opens.disabled ? null : (
				<span className={styles.play}>
					<svg aria-hidden="true" fill="currentColor" viewBox="0 -960 960 960">
						<path d="M336-216v-528l408 264-408 264Z" />
					</svg>
				</span>
			)}
		</ImageViewer.Trigger>
	);
}

/** A film in the viewer: it plays while it is the one looked at, silent until its sound is asked for. */
function LargeFilm({ name, src }: { readonly name: string; readonly src: string }) {
	const film = useRef<HTMLVideoElement>(null);
	useEffect(() => {
		const at = film.current;
		if (at === null) return;
		const seen = new IntersectionObserver(([entry]) => {
			if (entry?.isIntersecting === true) void at.play().catch(() => undefined);
			else at.pause();
		});
		seen.observe(at);
		return () => seen.disconnect();
	}, []);
	return <video aria-label={name} className={styles.large} controls loop muted playsInline ref={film} src={src} />;
}
