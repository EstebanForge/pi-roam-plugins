import { Button, Text } from "@earendil-works/elanor-react";
import type { ArchivedRow, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	ConfirmSheet,
	ErrorLine,
	NotAvailable,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./archive.module.css";
import { ArchiveTranscript, type ArchiveTranscriptItem, type ArchiveTranscriptResult } from "./contract.ts";
import { LoadingStatus } from "./loading-status.tsx";
import { messages } from "./messages.ts";

const NO_READ = [] as const;
const INFO = ["info"] as const;

type ViewerProps = {
	readonly pi: WorkspaceId;
	readonly row: ArchivedRow;
	readonly onClose: () => void;
};

/** Read-only viewer for a single archived session transcript, with Restore and Delete actions. */
export function ArchivedTranscriptView({ pi, row, onClose }: ViewerProps) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const name = row.name || t("untitledSession");
	const place = useWorkspace(row.parent, INFO);
	const parentHeld = place.kind === "ready" ? place.held : undefined;
	const move = parentHeld?.can.move;
	const mutateAction = useAction(parentHeld);
	const [confirming, setConfirming] = useState(false);

	const transcriptHold = useHeld(ArchiveTranscript, {}, NO_READ);
	const transcriptHeld = transcriptHold.kind === "ready" ? transcriptHold.held : undefined;
	const readAction = useAction(transcriptHeld);
	const { run: runRead } = readAction;
	const [result, setResult] = useState<ArchiveTranscriptResult>();
	const pageRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		if (result?.kind !== "ok" || result.items.length === 0) return;
		const el = pageRef.current;
		if (el !== null) el.scrollTop = el.scrollHeight;
	}, [result]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !confirming) {
				event.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [confirming, onClose]);

	useEffect(() => {
		if (transcriptHeld === undefined) return;
		let active = true;
		setResult(undefined);
		void runRead((ctx) => transcriptHeld.plain.read({ session: row.workspace }, ctx)).then((res) => {
			if (active && res.kind === "done") setResult(res.value);
		});
		return () => {
			active = false;
		};
	}, [transcriptHeld, row.workspace, runRead]);

	const placeName = row.parent === pi ? t("globalPlace") : place.kind === "ready" ? place.held.data.info.name : "";

	const restoreAndOpen = () => {
		if (move === undefined) return;
		void mutateAction.run(async (ctx) => {
			await move.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx);
			links.open({ kind: "workspace", workspace: row.workspace });
		});
	};

	const isLoading =
		transcriptHold.kind === "loading" || (transcriptHold.kind === "ready" && result === undefined && readAction.error === undefined);

	return (
		<section aria-label={name} className={styles.viewerPage} data-archive-viewer={row.workspace}>
			<div className={styles.page} ref={pageRef}>
				<div className={styles.content}>
					<div className={styles.viewerBar}>
						<Button
							data-archive-back=""
							hierarchy="tertiary"
							iconStart={<ArrowBackIcon />}
							onClick={onClose}
						>
							{t("backToArchive")}
						</Button>
						{move !== undefined && (
							<div className={styles.viewerActions}>
								<Button
									data-archive-delete={row.workspace}
									hierarchy="tertiary"
									onClick={() => setConfirming(true)}
									semantic="negative"
								>
									{t("delete")}
								</Button>
							</div>
						)}
					</div>

					<header className={styles.header}>
						<h1 className={styles.title}>{name}</h1>
						<p className={styles.subtitle}>
							{placeName && <span>{placeName}</span>}
							{placeName && <span aria-hidden="true"> / </span>}
							<TimeAgo at={row.archivedAt} />
						</p>
					</header>

					{transcriptHold.kind === "unavailable" && <NotAvailable />}
				{transcriptHold.kind === "failed" && (
					<div className={styles.card}>
						<div className={styles.emptyLine}>
							<ErrorLine text={transcriptHold.error} />
						</div>
					</div>
				)}
				{isLoading && (
					<div className={styles.card}>
						<div className={styles.emptyLine}>
							<LoadingStatus label={t("loading")} />
						</div>
					</div>
				)}
				{readAction.error !== undefined && (
					<div className={styles.card}>
						<div className={styles.emptyLine}>
							<ErrorLine text={readAction.error} />
						</div>
					</div>
				)}
				{result?.kind === "unavailable" && (
					<div className={styles.card}>
						<Text className={styles.emptyLine}>{t("transcriptUnavailable")}</Text>
					</div>
				)}
				{result?.kind === "ok" && result.items.length === 0 && (
					<div className={styles.card}>
						<Text className={styles.emptyLine}>{t("emptyTranscript")}</Text>
					</div>
				)}
				{result?.kind === "ok" && result.items.length > 0 && (
					<div className={styles.transcript} data-archive-transcript="" data-selectable="">
						{result.truncated && <p className={styles.transcriptNote}>{t("truncatedTranscript")}</p>}
						{groupTranscriptItems(result.items).map((segment) =>
							segment.kind === "message" ? (
								<TranscriptItemRow item={segment.item} key={segment.item.id} />
							) : (
								<ToolActivityGroup items={segment.items} key={segment.id} />
							),
						)}
					</div>
				)}

					{confirming && move !== undefined && (
						<ConfirmSheet
							act={t("delete")}
							data={{ "data-archive-confirm": row.workspace }}
							onClose={() => setConfirming(false)}
							onConfirm={async (ctx) => {
								await move.removeWorkspace({ workspace: row.workspace }, ctx);
								onClose();
							}}
							text={t("deleteText", name)}
							title={t("deleteTitle")}
						/>
					)}
				</div>
			</div>

			<footer className={styles.viewerFooter} data-archive-footer="">
				<div className={styles.viewerFooterInner}>
					<div className={styles.viewerFooterCopy}>
						<Text className={styles.viewerFooterText} data-archive-readonly="">
							{t("readOnlyBanner")}
						</Text>
						<ErrorLine text={mutateAction.error} />
					</div>
					{move !== undefined && (
						<Button
							aria-label={t("openSession", name)}
							data-archive-restore={row.workspace}
							hierarchy="primary"
							onClick={restoreAndOpen}
							pending={mutateAction.pending}
						>
							{t("restore")}
						</Button>
					)}
				</div>
			</footer>
		</section>
	);
}

const TOOL_CALL_ONLY_PATTERN = /^\[tool call: [^\]]+\](?:\n\[tool call: [^\]]+\])*$/;

function isNonChatItem(item: ArchiveTranscriptItem): boolean {
	if (item.role === "tool") return true;
	return item.role === "assistant" && TOOL_CALL_ONLY_PATTERN.test(item.text.trim());
}

type TranscriptSegment =
	| { readonly kind: "message"; readonly item: ArchiveTranscriptItem }
	| { readonly kind: "tools"; readonly id: number; readonly items: readonly ArchiveTranscriptItem[] };

function groupTranscriptItems(items: readonly ArchiveTranscriptItem[]): TranscriptSegment[] {
	const segments: TranscriptSegment[] = [];
	let pendingTools: ArchiveTranscriptItem[] = [];

	const flushTools = () => {
		if (pendingTools.length === 0) return;
		segments.push({ kind: "tools", id: pendingTools[0].id, items: pendingTools });
		pendingTools = [];
	};

	for (const item of items) {
		if (isNonChatItem(item)) {
			pendingTools.push(item);
		} else {
			flushTools();
			segments.push({ kind: "message", item });
		}
	}
	flushTools();
	return segments;
}

function ToolActivityGroup({ items }: { readonly items: readonly ArchiveTranscriptItem[] }) {
	const { t } = useMessages(messages);
	const hasError = items.some((item) => item.isError);
	const single = items.length === 1 ? items[0] : undefined;
	const label =
		single === undefined
			? t("toolSteps", items.length)
			: single.role === "tool"
				? single.toolName
					? t("roleToolNamed", single.toolName)
					: t("roleTool")
				: single.text.split("\n")[0];

	return (
		<details
			className={hasError ? `${styles.toolGroup} ${styles.toolGroupError}` : styles.toolGroup}
			data-archive-tool-group=""
		>
			<summary className={styles.toolGroupSummary}>
				<span>{label}</span>
				{hasError && <span className={styles.itemErrorTag}>{t("toolError")}</span>}
			</summary>
			<div className={styles.toolGroupBody}>
				{items.map((item) => (
					<TranscriptItemRow item={item} key={item.id} />
				))}
			</div>
		</details>
	);
}

function TranscriptItemRow({ item }: { readonly item: ArchiveTranscriptItem }) {
	const { t } = useMessages(messages);
	const label =
		item.role === "user"
			? item.author || t("roleUser")
			: item.role === "assistant"
				? t("roleAssistant")
				: item.toolName
					? t("roleToolNamed", item.toolName)
					: t("roleTool");

	const roleClass =
		item.role === "user"
			? styles.itemUser
			: item.role === "assistant"
				? styles.itemAssistant
				: item.isError
					? styles.itemToolError
					: styles.itemTool;

	return (
		<article className={`${styles.transcriptItem} ${roleClass}`} data-archive-item={item.role}>
			<div className={styles.itemHeader}>
				<span className={styles.itemRole}>{label}</span>
				{item.isError && <span className={styles.itemErrorTag}>{t("toolError")}</span>}
			</div>
			<pre className={styles.itemText}>{item.text}</pre>
		</article>
	);
}
