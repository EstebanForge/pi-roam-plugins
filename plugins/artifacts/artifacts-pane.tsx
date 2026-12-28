// The Artifacts pane, a side entry of a session view (`SessionParts`): the artifacts the session's agent declared as
// a list of cards (newest first), or the one open in the address (`route.value`) with a back header stripe above its
// viewer: markdown rendered, HTML in its sandboxed frame (opaque origin, scripts only), images as a slideshow, links
// opening in a new tab.

import { Markdown } from "@earendil-works/elanor-markdown/react";
import { IconButton, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type Access,
	ArrowBackIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ErrorLine,
	NotAvailable,
	useAction,
	useHeld,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import styles from "./artifacts.module.css";
import { Artifact, type ArtifactFile, type ArtifactId, type ArtifactRow, Artifacts } from "./contract.ts";
import { LoadingStatus } from "./loading-status.tsx";
import { messages } from "./messages.ts";
import { SendToAgent } from "./send-to-agent.tsx";

/** What the list reads: the session's artifact rows. */
const LIST_READ = ["rows"] as const;

/** What the viewer reads of the selected artifact. */
const VIEW_READ = ["found", "kind", "content", "url", "files", "createdAt", "allowNetwork"] as const;

/** Newest first: by declaration time, then by id (time ordered). */
function newestFirst(a: ArtifactRow, b: ArtifactRow): number {
	if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt;
	return a.artifact < b.artifact ? 1 : a.artifact > b.artifact ? -1 : 0;
}

/** The pane for session `session`: the artifacts as cards, newest first, or the one open in `route.value` with a back
 * header stripe. */
export function ArtifactsPaneView({ session, conversation, route }: SidePartProps<ArtifactId | undefined>) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session }), [session]);
	const listed = useHeld(Artifacts, params, LIST_READ);
	const rows = listed.kind === "ready" ? [...listed.held.data.rows.rows].sort(newestFirst) : [];
	const selected = route.value;
	if (selected === undefined) {
		return (
			<div className={styles.pane} data-artifacts-pane="">
				<div className={styles.list} data-artifacts-list="">
					{listed.kind === "loading" ? (
						<div className={styles.status}>
							<LoadingStatus label={t("loading")} />
						</div>
					) : listed.kind === "unavailable" ? (
						<NotAvailable />
					) : listed.kind === "failed" ? (
						<ErrorLine text={listed.error} />
					) : rows.length === 0 ? (
						<div className={styles.empty}>
							<Text>{t("empty")}</Text>
							<Text className={styles.hint}>{t("emptyHint")}</Text>
						</div>
					) : (
						<ul className={styles.cards}>
							{rows.map((row) => (
								<ArtifactCard key={row.artifact} row={row} onOpen={() => route.go(row.artifact)} />
							))}
						</ul>
					)}
				</div>
			</div>
		);
	}
	const selectedName = rows.find((row) => row.artifact === selected)?.name;
	return (
		<div className={styles.pane} data-artifacts-pane="">
			<div className={styles.header} data-artifact-header="">
				<IconButton
					aria-label={t("back")}
					data-artifact-back=""
					hierarchy="tertiary"
					onClick={() => route.go(undefined)}
				>
					<ArrowBackIcon />
				</IconButton>
				<span className={styles.headerTitle}>{selectedName ?? t("title")}</span>
				<div className={styles.headerActions}>
					<ArtifactSend
						session={session}
						conversation={conversation}
						artifact={selected}
						title={selectedName ?? t("title")}
					/>
				</div>
			</div>
			<div className={styles.viewer} data-artifacts-viewer="">
				<ArtifactViewer key={selected} session={session} artifact={selected} title={selectedName ?? ""} />
			</div>
		</div>
	);
}

/** What the agent receives when a person sends the artifact: the body, the link or the file names. */
function snapshotOf(data: {
	readonly kind: string;
	readonly content: string;
	readonly url: string;
	readonly files: readonly ArtifactFile[];
}): string {
	if (data.kind === "markdown" || data.kind === "html") return data.content;
	if (data.kind === "url") return data.url;
	return data.files.map((file) => `${file.name} (${file.mime})`).join("\n");
}

/** The viewer header's Send to Agent control: the open artifact's snapshot, reviewed before it leaves the pane. */
function ArtifactSend({
	session,
	conversation,
	artifact,
	title,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly artifact: ArtifactId;
	readonly title: string;
}) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session, artifact }), [session, artifact]);
	const hold = useHeld(Artifact, params, VIEW_READ);
	if (hold.kind !== "ready" || !hold.held.data.found) return null;
	return (
		<SendToAgent
			compact
			context={snapshotOf(hold.held.data)}
			source={t("sendSource", title)}
			t={t}
			target={{ session, conversation }}
			triggerLabel={t("paneSendTitle")}
		/>
	);
}

/** One artifact card in the list: its title, its kind pill and when it was declared; a press opens it. */
function ArtifactCard({ row, onOpen }: { readonly row: ArtifactRow; readonly onOpen: () => void }) {
	const { t } = useMessages(messages);
	return (
		<li className={styles.cardItem} data-artifact-card={row.artifact}>
			<button type="button" className={styles.card} onClick={onOpen}>
				<span className={styles.cardTitle}>{row.name}</span>
				<span className={styles.cardMeta}>
					<span className={styles.pill}>{t(kindKey(row.kind))}</span>
					<TimeAgo at={row.createdAt} />
				</span>
			</button>
		</li>
	);
}

/** The viewer of the selected artifact: a kind-specific body over its held state. */
function ArtifactViewer({
	session,
	artifact,
	title,
}: {
	readonly session: SessionId;
	readonly artifact: ArtifactId;
	readonly title: string;
}) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session, artifact }), [session, artifact]);
	const hold = useHeld(Artifact, params, VIEW_READ);
	if (hold.kind === "loading") return <LoadingStatus label={t("loading")} />;
	if (hold.kind === "unavailable") return <NotAvailable />;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const { found, kind, content, url, files } = hold.held.data;
	if (!found) return <NotAvailable />;
	const read = hold.held.can.read;
	if (kind === "markdown") {
		return (
			<div className={styles.markdown} data-artifact-markdown="">
				<Markdown text={content} breaks />
			</div>
		);
	}
	if (kind === "url") {
		return (
			<div className={styles.link} data-artifact-link="">
				<a href={url} target="_blank" rel="noopener noreferrer">
					{url}
				</a>
			</div>
		);
	}
	if (kind === "html") {
		const file = files[0];
		if (file === undefined || read === undefined) return <Text className={styles.hint}>{t("missingFile")}</Text>;
		return <ArtifactHtml read={read} fileRef={file.ref} title={title} />;
	}
	if (kind === "images") {
		if (files.length === 0 || read === undefined) return <Text className={styles.hint}>{t("missingFiles")}</Text>;
		return <ArtifactSlideshow read={read} files={files} title={title} />;
	}
	return null;
}

/** The message key of an artifact kind's pill label. */
function kindKey(kind: string): "kindMarkdown" | "kindHtml" | "kindImages" | "kindUrl" {
	switch (kind) {
		case "html":
			return "kindHtml";
		case "images":
			return "kindImages";
		case "url":
			return "kindUrl";
		default:
			return "kindMarkdown";
	}
}

/** One signed view address asked for a stored file: the address, or why there is none. */
type Loaded = { readonly ref: string; readonly url?: string; readonly error?: string };

/**
 * Asks `read.view` for `fileRef`'s signed address once per ref (and keeps it while the ref stays): an address is good
 * for an hour, so a re-render or a moved frame loads again without asking anew.
 */
function useViewUrl(read: Access<typeof Artifact, "read">, fileRef: string) {
	const action = useAction(read);
	const run = useEffectEvent(action.overlap);
	const [loaded, setLoaded] = useState<Loaded>();
	useEffect(() => {
		let current = true;
		void run((ctx) => read.view({ ref: fileRef }, ctx)).then((answer) => {
			if (!current) return;
			if (answer.kind === "done") setLoaded({ ref: fileRef, url: answer.value.url });
			else if (answer.kind === "failed") setLoaded({ ref: fileRef, error: answer.error });
		});
		return () => {
			current = false;
		};
	}, [fileRef, read]);
	return loaded?.ref === fileRef ? loaded : undefined;
}

/** The artifact's HTML in its sandboxed frame: an opaque origin, scripts only, nothing from the Pi. */
function ArtifactHtml({
	read,
	fileRef,
	title,
}: {
	readonly read: Access<typeof Artifact, "read">;
	readonly fileRef: string;
	readonly title: string;
}) {
	const { t } = useMessages(messages);
	const loaded = useViewUrl(read, fileRef);
	if (loaded?.error !== undefined) return <ErrorLine text={loaded.error} />;
	if (loaded?.url === undefined) return <LoadingStatus label={t("loading")} />;
	return (
		<iframe className={styles.frame} data-artifact-html="" sandbox="allow-scripts" src={loaded.url} title={title} />
	);
}

/** One stored image, shown by its signed address. */
function ArtifactImage({
	read,
	fileRef,
	alt,
}: {
	readonly read: Access<typeof Artifact, "read">;
	readonly fileRef: string;
	readonly alt: string;
}) {
	const { t } = useMessages(messages);
	const loaded = useViewUrl(read, fileRef);
	if (loaded?.error !== undefined) return <ErrorLine text={loaded.error} />;
	if (loaded?.url === undefined) return <LoadingStatus label={t("loading")} />;
	return <img className={styles.image} data-artifact-image="" src={loaded.url} alt={alt} />;
}

/** The images of an artifact as a slideshow: one shown at a time, with previous, next and a counter. */
function ArtifactSlideshow({
	read,
	files,
	title,
}: {
	readonly read: Access<typeof Artifact, "read">;
	readonly files: readonly ArtifactFile[];
	readonly title: string;
}) {
	const { t } = useMessages(messages);
	const [index, setIndex] = useState(0);
	const shown = Math.min(index, files.length - 1);
	const file = files[shown];
	if (file === undefined) return null;
	return (
		<div className={styles.slideshow} data-artifact-slideshow={shown}>
			<div className={styles.bar}>
				<IconButton aria-label={t("previous")} disabled={shown <= 0} onClick={() => setIndex(shown - 1)}>
					<ChevronLeftIcon />
				</IconButton>
				<Text data-artifact-counter="">{t("counter", shown + 1, files.length)}</Text>
				<IconButton aria-label={t("next")} disabled={shown >= files.length - 1} onClick={() => setIndex(shown + 1)}>
					<ChevronRightIcon />
				</IconButton>
			</div>
			<div className={styles.imageArea}>
				<ArtifactImage key={file.ref} read={read} fileRef={file.ref} alt={`${title} (${shown + 1})`} />
			</div>
		</div>
	);
}
