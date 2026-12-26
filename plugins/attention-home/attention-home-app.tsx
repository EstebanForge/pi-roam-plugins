import { Button, IconButton, Text } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type RequestView, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	type AppProps,
	ChevronRightIcon,
	CloseIcon,
	CloseSmallIcon,
	DockToRightIcon,
	ErrorLine,
	InboxIcon,
	MenuIcon,
	navigate,
	NotAvailable,
	SearchIcon,
	TaskAltIcon,
	useAction,
	useComponent,
	useLinks,
	useMe,
	useMessages,
	useNarrowViewport,
	useSelection,
	useSheet,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem, usePhoneNavigation, useSharedPhoneBar } from "@earendil-works/pi-roam/v1/web/chrome";
import { StartComposer, useDrawerSwipe } from "@earendil-works/pi-roam/v1/web/coding";
import { markOf, reasonOf, SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./attention-home.module.css";
import { CodingRailDrawer } from "./coding-rail-drawer.tsx";
import { ActiveSessions, RecentSessions, UnreadSessions } from "./contract.ts";
import { type InboxState, useAttentionInbox } from "./inbox-state.ts";
import { messages } from "./messages.ts";
import {
	dedupeSections,
	inboxHref,
	inboxRequestHref,
	matchesQuery,
	type SessionListRow,
	sessionCodingDestination,
	sessionTarget,
} from "./view-model.ts";

const INFO = ["info"] as const;

export function AttentionHomeView(_props: AppProps) {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	if (pi.kind === "unavailable") return <NotAvailable />;
	if (pi.kind === "failed") return <ErrorLine text={pi.error} />;
	if (pi.kind !== "ready") return null;
	return <AttentionHomeContent pi={pi.held.data.info.workspace} />;
}

function AttentionHomeContent({ pi }: { readonly pi: WorkspaceId }) {
	const { t, locale } = useMessages(messages);
	const links = useLinks();
	const me = useMe();
	const person = me?.kind === "person" ? me.person : undefined;
	const inbox = useAttentionInbox(person);
	const activeHold = useSelection(ActiveSessions, { workspace: pi });
	const unreadHold = useSelection(UnreadSessions, { workspace: pi });
	const recentHold = useSelection(RecentSessions, { workspace: pi });
	const moreAction = useAction();
	const Composer = useComponent(StartComposer);
	const [query, setQuery] = useState("");
	const [composerOpen, setComposerOpen] = useState(false);

	const narrow = useNarrowViewport();
	const shared = useSharedPhoneBar();
	const sheet = useSheet();
	const drawerOpen = sheet.isOpen("sessions");
	const { open: openSheet, close: closeSheet } = sheet;
	const openDrawer = useCallback(() => openSheet("sessions"), [openSheet]);
	const pageRef = useRef<HTMLElement>(null);
	const swipe = useDrawerSwipe({
		side: "start",
		within: pageRef,
		enabled: narrow,
		open: drawerOpen,
		onOpen: openDrawer,
	});
	const drawerShown = drawerOpen || swipe.swiping;

	useEffect(() => {
		const focused = document.activeElement;
		if (drawerShown && focused instanceof HTMLElement && pageRef.current?.contains(focused)) {
			focused.blur();
		}
	}, [drawerShown]);

	const drawerButton = useMemo(
		() => (
			<IconButton
				aria-label={t("openSessions")}
				className={shared ? undefined : styles.menuBtn}
				data-attention-home-menu=""
				density={shared ? "default" : "compact"}
				hierarchy="tertiary"
				onClick={openDrawer}
			>
				{shared ? <DockToRightIcon /> : <MenuIcon />}
			</IconButton>
		),
		[openDrawer, shared, t],
	);

	const grouped = useMemo(
		() =>
			dedupeSections({
				active: activeHold.kind === "ready" ? activeHold.rows : [],
				unread: unreadHold.kind === "ready" ? unreadHold.rows : [],
				recent: recentHold.kind === "ready" ? recentHold.rows : [],
			}),
		[activeHold, unreadHold, recentHold],
	);

	const hasQuery = query.trim() !== "";
	const filtered = useMemo(
		() => ({
			active: grouped.active.filter((row) => matchesQuery(row, query)),
			unread: grouped.unread.filter((row) => matchesQuery(row, query)),
			recent: grouped.recent.filter((row) => matchesQuery(row, query)),
		}),
		[grouped, query],
	);
	const totalMatches = filtered.active.length + filtered.unread.length + filtered.recent.length;

	const needsYouCount = inbox.kind === "ready" ? inbox.count : 0;
	const hasFailed = grouped.active.some((row) => markOf(row) === "failed");
	const inboxHasIssue = inbox.kind === "failed";
	const activeHasIssue = activeHold.kind === "failed";
	const unreadHasIssue = unreadHold.kind === "failed";
	const allReady =
		(inbox.kind === "ready" || inbox.kind === "unavailable") &&
		activeHold.kind === "ready" &&
		unreadHold.kind === "ready";
	const allCaughtUp =
		!hasQuery &&
		allReady &&
		needsYouCount === 0 &&
		grouped.active.length === 0 &&
		grouped.unread.length === 0;

	return (
		<section className={styles.page} data-attention-home="" aria-label={t("app")} ref={pageRef}>
			{shared ? (
				<SharedSessionsNav button={drawerButton} />
			) : narrow ? (
				<TitleBarItem id="estebanforge.attentionhome.rail-open">{drawerButton}</TitleBarItem>
			) : null}

			<div className={styles.content}>
				<header className={styles.header}>
					<div className={styles.headerTop}>
						<div className={styles.titleLeading}>
							{!narrow && drawerButton}
							<div className={styles.titleGroup}>
								<h1 className={styles.title}>{t("app")}</h1>
								<p className={styles.subtitle}>{t("subtitle")}</p>
							</div>
						</div>
						{Composer !== undefined && (
							<Button
								className={styles.newBtn}
								data-attention-home-new=""
								hierarchy="secondary"
								iconStart={composerOpen ? <CloseIcon /> : <AddIcon />}
								onClick={() => setComposerOpen((open) => !open)}
							>
								{composerOpen ? t("closeNewSession") : t("newSession")}
							</Button>
						)}
					</div>

					<div className={styles.searchWrap}>
						<span aria-hidden="true" className={styles.searchIcon}>
							<SearchIcon />
						</span>
						<input
							aria-label={t("searchPlaceholder")}
							className={styles.searchInput}
							data-attention-home-search=""
							onChange={(event) => setQuery(event.currentTarget.value)}
							placeholder={t("searchPlaceholder")}
							type="search"
							value={query}
						/>
						{hasQuery && (
							<button
								aria-label={t("clearSearch")}
								className={styles.searchClear}
								onClick={() => setQuery("")}
								type="button"
							>
								<CloseSmallIcon />
							</button>
						)}
					</div>

					{!hasQuery && (
						<div className={styles.summaryRow} aria-label={t("app")}>
							<a
								className={styles.summaryPill}
								data-active={needsYouCount > 0 ? "true" : "false"}
								data-tone="needs-you"
								href={inboxHref()}
								onClick={(event) => {
									if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
									event.preventDefault();
									navigate(inboxHref());
								}}
							>
								<span aria-hidden="true" className={styles.summaryDot} />
								{t("needsYou")} {inbox.kind === "ready" ? needsYouCount.toLocaleString(locale) : "-"}
							</a>
							<span
								className={styles.summaryPill}
								data-active={grouped.active.length > 0 ? "true" : "false"}
								data-tone={hasFailed ? "failed" : "active"}
							>
								<span aria-hidden="true" className={styles.summaryDot} />
								{t("active")} {activeHold.kind === "ready" ? grouped.active.length.toLocaleString(locale) : "-"}
							</span>
							<span
								className={styles.summaryPill}
								data-active={grouped.unread.length > 0 ? "true" : "false"}
								data-tone="unread"
							>
								<span aria-hidden="true" className={styles.summaryDot} />
								{t("unread")} {unreadHold.kind === "ready" ? grouped.unread.length.toLocaleString(locale) : "-"}
							</span>
						</div>
					)}
				</header>

				{composerOpen && Composer !== undefined && (
					<section className={styles.composerCard} data-attention-home-composer="">
						<Composer
							onStarted={(session) => {
								setComposerOpen(false);
								links.open(sessionTarget(session), sessionCodingDestination());
							}}
							place={pi}
						/>
					</section>
				)}

				{allCaughtUp && (
					<div className={styles.caughtUp} data-attention-home-caught-up="">
						<span className={styles.caughtUpLead}>
							<span aria-hidden="true" className={styles.caughtUpIcon}>
								<TaskAltIcon />
							</span>
							{t("allCaughtUp")}
						</span>
						<a
							className={styles.actionLink}
							href={inboxHref()}
							onClick={(event) => {
								if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
								event.preventDefault();
								navigate(inboxHref());
							}}
						>
							{t("openInbox")}
						</a>
					</div>
				)}

				{!hasQuery && (needsYouCount > 0 || inboxHasIssue) && (
					<NeedsYouSection inbox={inbox} locale={locale} />
				)}

				{hasQuery && totalMatches === 0 && (
					<div className={styles.emptyCard}>
						<Text className={styles.emptyLine}>{t("noMatches")}</Text>
					</div>
				)}

				{(filtered.active.length > 0 || (!hasQuery && activeHasIssue)) && (
					<SessionSection
						dataKey="active"
						holdKind={activeHold.kind}
						holdError={activeHold.kind === "failed" ? activeHold.error : undefined}
						locale={locale}
						pi={pi}
						rows={filtered.active}
						title={t("active")}
					/>
				)}

				{(filtered.unread.length > 0 || (!hasQuery && unreadHasIssue)) && (
					<SessionSection
						dataKey="unread"
						holdKind={unreadHold.kind}
						holdError={unreadHold.kind === "failed" ? unreadHold.error : undefined}
						locale={locale}
						pi={pi}
						rows={filtered.unread}
						title={t("unread")}
					/>
				)}

				{(!hasQuery || filtered.recent.length > 0) && (
					<SessionSection
						dataKey="recent"
						emptyText={hasQuery ? undefined : t("noRecent")}
						holdKind={recentHold.kind}
						holdError={recentHold.kind === "failed" ? recentHold.error : undefined}
						locale={locale}
						pi={pi}
						rows={filtered.recent}
						title={t("recent")}
						footer={
							recentHold.kind === "ready" && recentHold.moreAfter ? (
								<div className={styles.moreRow}>
									<Button
										data-attention-home-more=""
										hierarchy="tertiary"
										onClick={() => moreAction.run(recentHold.more)}
										pending={moreAction.pending}
									>
										{t("loadMore")}
									</Button>
									<ErrorLine text={moreAction.error} />
								</div>
							) : null
						}
					/>
				)}
			</div>

			<CodingRailDrawer
				needsYouCount={needsYouCount}
				onClose={closeSheet}
				onNewSession={Composer !== undefined ? () => setComposerOpen(true) : undefined}
				open={drawerShown}
				pi={pi}
				shared={shared}
				swipe={swipe}
			/>
		</section>
	);
}

function SharedSessionsNav({ button }: { readonly button: ReactNode }) {
	usePhoneNavigation({ rail: button, row: undefined, notice: undefined });
	return null;
}

function NeedsYouSection({
	inbox,
	locale,
}: {
	readonly inbox: InboxState;
	readonly locale: string | undefined;
}) {
	const { t } = useMessages(messages);
	const count = inbox.kind === "ready" ? inbox.count : 0;
	const remaining = inbox.kind === "ready" ? Math.max(0, inbox.count - inbox.page.rows.length) : 0;

	return (
		<section className={styles.section} data-attention-home-section="needs-you">
			<div className={styles.sectionHeader}>
				<h2 className={styles.sectionTitle}>
					{t("needsYou")}
					{inbox.kind === "ready" && count > 0 && (
						<span className={`${styles.badge} ${styles.badgeAlert}`} data-attention-home-count="needs-you">
							{t("inboxWaitingBadge", count.toLocaleString(locale))}
						</span>
					)}
				</h2>
				<a
					className={styles.actionLink}
					href={inboxHref()}
					onClick={(event) => {
						if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
						event.preventDefault();
						navigate(inboxHref());
					}}
				>
					{t("openInbox")}
				</a>
			</div>

			{inbox.kind === "failed" && (
				<div className={styles.card}>
					<div className={styles.moreRow}>
						<ErrorLine text={t("inboxLoadFailed")} />
						<Button hierarchy="tertiary" onClick={inbox.retry}>
							{t("retry")}
						</Button>
					</div>
				</div>
			)}
			{inbox.kind === "ready" && inbox.page.rows.length > 0 && (
				<div className={styles.card}>
					<ul className={styles.list}>
						{inbox.page.rows.map((row) => (
							<li className={styles.listItem} key={row.request}>
								<RequestRow row={row} />
							</li>
						))}
					</ul>
				</div>
			)}
			{remaining > 0 && (
				<div className={styles.moreRow}>
					<a
						className={styles.actionLink}
						href={inboxHref()}
						onClick={(event) => {
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
							event.preventDefault();
							navigate(inboxHref());
						}}
					>
						{t("moreRequests", remaining.toLocaleString(locale))}
					</a>
				</div>
			)}
		</section>
	);
}

function RequestRow({ row }: { readonly row: RequestView }) {
	const { t } = useMessages(messages);
	const href = inboxRequestHref(row.request);
	return (
		<a
			aria-label={t("openRequestInInbox", row.description)}
			className={styles.rowLink}
			data-attention-home-request={row.request}
			href={href}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
				event.preventDefault();
				navigate(href);
			}}
		>
			<span aria-hidden="true" className={styles.rowIcon}>
				<InboxIcon />
			</span>
			<span className={styles.rowBody}>
				<span className={styles.rowTitle}>{row.description}</span>
				<span className={styles.rowMeta}>
					<span className={styles.rowPlace}>
						{row.asker} / {row.place.replace(/^Root › /, "")}
					</span>
				</span>
			</span>
			<span className={styles.rowEnd}>
				<span className={styles.rowTime}>
					<TimeAgo at={row.raisedAt} />
				</span>
				<span aria-hidden="true" className={styles.rowChevron}>
					<ChevronRightIcon />
				</span>
			</span>
		</a>
	);
}

function SessionSection({
	dataKey,
	title,
	rows,
	holdKind,
	holdError,
	emptyText,
	locale,
	pi,
	footer,
}: {
	readonly dataKey: "active" | "unread" | "recent";
	readonly title: string;
	readonly rows: readonly SessionListRow[];
	readonly holdKind: "loading" | "unavailable" | "failed" | "ready";
	readonly holdError: string | undefined;
	readonly emptyText?: string;
	readonly locale: string | undefined;
	readonly pi: WorkspaceId;
	readonly footer?: ReactNode;
}) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.section} data-attention-home-section={dataKey}>
			<div className={styles.sectionHeader}>
				<h2 className={styles.sectionTitle}>
					{title}
					{rows.length > 0 && (
						<span className={styles.badge} data-attention-home-count={dataKey}>
							{rows.length.toLocaleString(locale)}
						</span>
					)}
				</h2>
			</div>

			{holdKind === "loading" && (
				<div className={styles.card}>
					<Text className={styles.emptyLine}>{t("loading")}</Text>
				</div>
			)}
			{holdKind === "failed" && (
				<div className={styles.card}>
					<div className={styles.moreRow}>
						<ErrorLine text={holdError} />
					</div>
				</div>
			)}
			{holdKind === "ready" && rows.length === 0 && emptyText !== undefined && (
				<div className={styles.card}>
					<Text className={styles.emptyLine}>{emptyText}</Text>
				</div>
			)}
			{rows.length > 0 && (
				<div className={styles.card}>
					<ul className={styles.list}>
						{rows.map((row) => (
							<li className={styles.listItem} key={row.row}>
								<SessionRowItem pi={pi} row={row} />
							</li>
						))}
					</ul>
				</div>
			)}
			{footer}
		</section>
	);
}

function SessionRowItem({ pi, row }: { readonly pi: WorkspaceId; readonly row: SessionListRow }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const Mark = useComponent(SessionMark);
	const status = markOf(row);
	const reason = reasonOf(row);
	const name = row.name || t("untitledSession");
	const target = sessionTarget(row.row);
	const to = sessionCodingDestination();
	const href = links.href(target, to);
	const statusLabel =
		status === "failed"
			? t("sessionStatusFailed")
			: status === "working"
				? t("sessionStatusWorking")
				: status === "unread"
					? t("sessionStatusUnread")
					: t("sessionStatusIdle");

	return (
		<a
			aria-label={t("openSessionInCoding", name)}
			className={styles.rowLink}
			data-attention-home-session={row.row}
			data-attention-home-status={status}
			href={href}
			onClick={(event) => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
				event.preventDefault();
				links.open(target, to);
			}}
		>
			<span aria-hidden="true" className={styles.rowIcon}>
				{Mark !== undefined ? <Mark reason={reason} status={status} /> : null}
			</span>
			<span className={styles.rowBody}>
				<span className={styles.rowTitle}>{name}</span>
				<span className={styles.rowMeta}>
					<span className={styles.rowPlace}>
						<PlaceLabel parent={row.parent} pi={pi} />
					</span>
					{status !== "idle" && (
						<>
							<span aria-hidden="true" className={styles.statusDot}>/</span>
							<span className={styles.statusText} data-tone={status}>
								{statusLabel}
							</span>
						</>
					)}
					{reason && (
						<>
							<span aria-hidden="true" className={styles.statusDot}>/</span>
							<span className={styles.rowPlace}>{reason}</span>
						</>
					)}
				</span>
			</span>
			<span className={styles.rowEnd}>
				<span className={styles.rowTime}>
					<TimeAgo at={row.touchedAt} />
				</span>
				<span aria-hidden="true" className={styles.rowChevron}>
					<ChevronRightIcon />
				</span>
			</span>
		</a>
	);
}

function PlaceLabel({ parent, pi }: { readonly parent: WorkspaceId; readonly pi: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(parent === pi ? undefined : parent, INFO);
	if (parent === pi) return <>{t("globalPlace")}</>;
	if (hold.kind !== "ready") return null;
	return <>{hold.held.data.info.name}</>;
}
