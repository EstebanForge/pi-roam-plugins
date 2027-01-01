import { Button, Text } from "@earendil-works/elanor-react";
import { type ArchivedRow, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	NotAvailable,
	type ThingViewProps,
	useAction,
	useArchived,
	useKindIcon,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import styles from "./archive.module.css";
import { ArchiveBoard } from "./contract.ts";
import { LoadingStatus } from "./loading-status.tsx";
import { messages } from "./messages.ts";
import { ArchivedTranscriptView } from "./transcript-view.tsx";

const INFO = ["info"] as const;

/** The board thing's view, drawn by Coding's main area beside its rail. */
export function ArchiveBoardViewImpl({ workspace }: ThingViewProps<typeof ArchiveBoard>) {
	return <ArchivePage pi={workspace} />;
}

function ArchivePage({ pi }: { readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const archived = useArchived(pi, { screen: CodingApp });
	const moreAction = useAction();
	const [viewing, setViewing] = useState<ArchivedRow>();

	if (viewing !== undefined) {
		return <ArchivedTranscriptView onClose={() => setViewing(undefined)} pi={pi} row={viewing} />;
	}

	return (
		<section aria-label={t("app")} className={styles.page} data-archive-page="">
			<div className={styles.content}>
				<header className={styles.header}>
					<h1 className={styles.title}>{t("app")}</h1>
					<p className={styles.subtitle}>{t("subtitle")}</p>
				</header>

				{archived.kind === "loading" && (
					<div className={styles.card}>
						<div className={styles.emptyLine}>
							<LoadingStatus label={t("loading")} />
						</div>
					</div>
				)}
				{archived.kind === "unavailable" && <NotAvailable />}
				{archived.kind === "failed" && (
					<div className={styles.card}>
						<div className={styles.emptyLine}>
							<ErrorLine text={archived.error} />
						</div>
					</div>
				)}
				{archived.kind === "ready" && archived.rows.length === 0 && (
					<div className={styles.card}>
						<Text className={styles.emptyLine}>{t("nothingArchived")}</Text>
					</div>
				)}
				{archived.kind === "ready" && archived.rows.length > 0 && (
					<>
						<ul className={styles.grid} data-archive-list="">
							{archived.rows.map((row) => (
								<li key={row.workspace}>
									<ArchiveCard onView={() => setViewing(row)} pi={pi} row={row} />
								</li>
							))}
						</ul>
						{archived.moreAfter && (
							<div className={styles.moreRow}>
								<Button
									data-archive-more=""
									hierarchy="tertiary"
									onClick={() => moreAction.run(archived.more)}
									pending={moreAction.pending}
								>
									{t("loadMore")}
								</Button>
								<ErrorLine text={moreAction.error} />
							</div>
						)}
					</>
				)}
			</div>
		</section>
	);
}

function ArchiveCard({
	pi,
	row,
	onView,
}: {
	readonly pi: WorkspaceId;
	readonly row: ArchivedRow;
	readonly onView: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const kindIcon = useKindIcon();
	const Icon = kindIcon(row.kind);
	const name = row.name || t("untitledSession");
	const isSession = row.kind === SessionWorkspace.name;
	const place = useWorkspace(row.parent, INFO);
	const held = place.kind === "ready" ? place.held : undefined;
	const move = held?.can.move;
	const action = useAction(held);
	const [confirming, setConfirming] = useState(false);
	const placeName = row.parent === pi ? t("globalPlace") : place.kind === "ready" ? place.held.data.info.name : "";

	const restoreAndOpen = () => {
		if (move === undefined) return;
		void action.run(async (ctx) => {
			await move.archiveWorkspace({ workspace: row.workspace, archived: false }, ctx);
			links.open({ kind: "workspace", workspace: row.workspace });
		});
	};

	const headContent = (
		<>
			<span aria-hidden="true" className={styles.cardIcon}>
				<Icon />
			</span>
			<div className={styles.cardText}>
				<h2 className={styles.cardTitle}>{name}</h2>
				<span className={styles.cardMeta}>
					{placeName && <span className={styles.cardPlace}>{placeName}</span>}
					<span aria-hidden="true" className={styles.statusDot}>
						/
					</span>
					<span className={styles.cardTime}>
						<TimeAgo at={row.archivedAt} />
					</span>
				</span>
			</div>
		</>
	);

	return (
		<article aria-label={t("archivedAt", name)} className={styles.archiveCard} data-archive-card={row.workspace}>
			{isSession ? (
				<button
					aria-label={t("viewSession", name)}
					className={styles.cardHeadButton}
					data-archive-view={row.workspace}
					onClick={onView}
					type="button"
				>
					{headContent}
				</button>
			) : (
				<div className={styles.cardHead}>{headContent}</div>
			)}
			{move !== undefined && (
				<div className={styles.cardActions}>
					<Button
						aria-label={t("openSession", name)}
						data-archive-restore={row.workspace}
						hierarchy="secondary"
						onClick={restoreAndOpen}
						pending={action.pending}
					>
						{t("restore")}
					</Button>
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
			<ErrorLine text={action.error} />
			{confirming && move !== undefined && (
				<ConfirmSheet
					act={t("delete")}
					data={{ "data-archive-confirm": row.workspace }}
					onClose={() => setConfirming(false)}
					onConfirm={(ctx) => move.removeWorkspace({ workspace: row.workspace }, ctx)}
					text={t("deleteText", name)}
					title={t("deleteTitle")}
				/>
			)}
		</article>
	);
}
