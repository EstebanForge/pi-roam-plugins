import { Button, Drawer, IconButton, Stack } from "@earendil-works/elanor-react";
import type { ChildRow, EpochMs, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	AddIcon,
	ArchiveIcon,
	CodeIcon,
	FolderIcon,
	homePath,
	InboxIcon,
	KeyboardArrowDownIcon,
	LayersIcon,
	LockIcon,
	Menu,
	MoreHorizIcon,
	navigate,
	PiMark,
	SettingsIcon,
	useArchived,
	useComponent,
	useLinkHref,
	useLinks,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { DrawerSwipe } from "@earendil-works/pi-roam/v1/web/coding";
import { CommandMenuButton } from "@earendil-works/pi-roam/v1/web/commands";
import { SessionMark, TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type CSSProperties, type ReactNode, useState } from "react";
import styles from "./coding-rail-drawer.module.css";
import { messages } from "./messages.ts";
import { inboxHref, sessionCodingDestination, sessionTarget } from "./view-model.ts";

const INFO_CHILDREN = ["info", "children"] as const;

type RailStatus = "failed" | "working" | "unread" | "idle";

function childStatus(child: ChildRow): { readonly status: RailStatus; readonly reason: string | undefined } {
	if (child.presence.kind !== "present") return { status: "idle", reason: undefined };
	const summary = child.presence.summary;
	const reason = typeof summary?.reason === "string" ? summary.reason : undefined;
	if (child.presence.attention === "failed") return { status: "failed", reason };
	if (child.presence.attention === "working") return { status: "working", reason };
	const answeredAt = typeof summary?.answeredAt === "number" ? summary.answeredAt : 0;
	const readAtRaw = child.presence.marks[ReadAt.name];
	const readAt = typeof readAtRaw === "number" ? readAtRaw : 0;
	if (answeredAt > readAt) return { status: "unread", reason: undefined };
	return { status: "idle", reason: undefined };
}

function childTouchedAt(child: ChildRow): EpochMs {
	return child.presence.kind === "present" ? child.presence.touchedAt : (0 as EpochMs);
}

function sortChildren(rows: readonly ChildRow[]): readonly ChildRow[] {
	const sessions: ChildRow[] = [];
	const places: ChildRow[] = [];
	for (const row of rows) {
		if (row.kind === SessionWorkspace.name) sessions.push(row);
		else places.push(row);
	}
	sessions.sort((a, b) => childTouchedAt(b) - childTouchedAt(a));
	places.sort((a, b) => a.name.localeCompare(b.name));
	return [...sessions, ...places];
}

export function CodingRailDrawer({
	pi,
	open,
	shared,
	swipe,
	needsYouCount,
	onClose,
	onNewSession,
}: {
	readonly pi: WorkspaceId;
	readonly open: boolean;
	readonly shared: boolean;
	readonly swipe: DrawerSwipe;
	readonly needsYouCount: number;
	readonly onClose: () => void;
	readonly onNewSession?: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const href = useLinkHref();
	const SearchButton = useComponent(CommandMenuButton);
	const belowBar = shared ? styles.belowBar : undefined;

	return (
		<Drawer.Root
			onOpenChange={(next) => {
				if (!next) onClose();
			}}
			open={open}
			swipeDirection="left"
		>
			<Drawer.Portal keepMounted>
				<Drawer.Backdrop className={belowBar} ref={swipe.backdrop} />
				<Drawer.Viewport className={belowBar}>
					<Drawer.Popup
						className={styles.drawer}
						data-attention-home-drawer={open ? "" : undefined}
						initialFocus={swipe.swiping ? false : undefined}
						ref={swipe.popup}
					>
						<Drawer.Title className={styles.srOnly}>{t("rail")}</Drawer.Title>

						<div className={styles.scroll}>
							<nav aria-label={t("rail")} className={styles.rail}>
								<Stack align="stretch" className={`${styles.controls} ${styles.actions}`}>
									<div className={styles.top}>
										<Button
											className={styles.newAction}
											hierarchy="tertiary"
											iconStart={<AddIcon />}
											onClick={() => {
												onClose();
												if (onNewSession) onNewSession();
												else navigate(homePath(["~new", pi], CodingApp));
											}}
										>
											<span className={styles.name}>{t("new")}</span>
										</Button>

										<Menu.Root>
											<Menu.Trigger
												render={
													<IconButton
														aria-label={t("moreActions")}
														className={styles.moreBtn}
														density="compact"
														hierarchy="tertiary"
													/>
												}
											>
												<MoreHorizIcon />
											</Menu.Trigger>
											<Menu.Portal>
												<Menu.Positioner align="end" sideOffset={4}>
													<Menu.Popup>
														<Menu.Item
															closeOnClick
															icon={<AddIcon />}
															onClick={() => {
																onClose();
																if (onNewSession) onNewSession();
																else navigate(homePath(["~new", pi], CodingApp));
															}}
														>
															{t("newSession")}
														</Menu.Item>
														<Menu.Item
															closeOnClick
															icon={<CodeIcon />}
															onClick={() => {
																onClose();
																navigate(homePath([], CodingApp));
															}}
														>
															{t("openCoding")}
														</Menu.Item>
													</Menu.Popup>
												</Menu.Positioner>
											</Menu.Portal>
										</Menu.Root>
									</div>

									{SearchButton !== undefined && (
										<SearchButton onPress={onClose}>
											<span className={styles.name}>{t("search")}</span>
										</SearchButton>
									)}
								</Stack>

								<div className={styles.tree}>
									<TreeLevel depth={0} onClose={onClose} workspace={pi}>
										<ArchiveFold onClose={onClose} root={pi} />
									</TreeLevel>
								</div>
							</nav>
						</div>

						<div className={`${styles.controls} ${styles.foot}`}>
							<a
								aria-label={t("home")}
								className={styles.footMark}
								href={href(homePath([]))}
								onClick={(event) => {
									if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
									event.preventDefault();
									onClose();
									navigate(homePath([]));
								}}
							>
								<PiMark size={20} />
							</a>

							<div className={styles.footRight}>
								<IconButton
									aria-label={t("openInbox")}
									className={styles.footBtn}
									density="compact"
									hierarchy="tertiary"
									onClick={() => {
										onClose();
										navigate(inboxHref());
									}}
								>
									<span className={styles.inboxGlyph}>
										<InboxIcon />
										{needsYouCount > 0 && <span aria-hidden="true" className={styles.inboxDot} />}
									</span>
								</IconButton>

								<IconButton
									aria-label={t("openCoding")}
									className={styles.footBtn}
									density="compact"
									hierarchy="tertiary"
									onClick={() => {
										onClose();
										navigate(homePath([], CodingApp));
									}}
								>
									<LayersIcon />
								</IconButton>

								<IconButton
									aria-label={t("settings")}
									className={styles.footBtn}
									density="compact"
									hierarchy="tertiary"
									onClick={() => {
										onClose();
										links.open({ kind: "workspace", workspace: pi }, { kind: "settings" });
									}}
								>
									<SettingsIcon />
								</IconButton>
							</div>
						</div>
					</Drawer.Popup>
				</Drawer.Viewport>
			</Drawer.Portal>
		</Drawer.Root>
	);
}

function TreeLevel({
	workspace,
	depth,
	onClose,
	children,
}: {
	readonly workspace: WorkspaceId;
	readonly depth: number;
	readonly onClose: () => void;
	readonly children?: ReactNode;
}) {
	const { t } = useMessages(messages);
	const hold = useWorkspace(workspace, INFO_CHILDREN);
	if (hold.kind !== "ready") return children ? <>{children}</> : null;
	const rows = sortChildren(hold.held.data.children.rows);
	const style = { "--rail-depth": depth } as CSSProperties;

	return (
		<div className={styles.level} style={style}>
			{rows.length === 0 && depth > 0 && <div className={styles.quiet}>{t("nothingHereYet")}</div>}
			{rows.map((row) =>
				row.kind === SessionWorkspace.name ? (
					<SessionTreeRow key={row.workspace} onClose={onClose} row={row} />
				) : (
					<PlaceTreeRow depth={depth} key={row.workspace} onClose={onClose} row={row} />
				),
			)}
			{children}
		</div>
	);
}

function PlaceTreeRow({
	row,
	depth,
	onClose,
}: {
	readonly row: ChildRow;
	readonly depth: number;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(depth === 0);
	const isPrivate = row.presence.kind === "present" && row.presence.access.private;

	return (
		<div className={styles.placeNode}>
			<div className={`${styles.line} ${styles.hasLead}`}>
				<button
					aria-expanded={open}
					aria-label={row.name}
					className={styles.foldBtn}
					onClick={() => setOpen((prev) => !prev)}
					type="button"
				>
					<span aria-hidden="true" className={styles.chevron}>
						<KeyboardArrowDownIcon />
					</span>
				</button>
				<button
					aria-expanded={open}
					className={styles.placeNameBtn}
					onClick={() => setOpen((prev) => !prev)}
					type="button"
				>
					<span className={styles.name}>{row.name || t("untitledSession")}</span>
				</button>
				<span className={styles.end}>
					{isPrivate && (
						<span aria-label={t("privatePlace")} className={styles.lockIcon}>
							<LockIcon />
						</span>
					)}
				</span>
			</div>
			{open && <TreeLevel depth={depth + 1} onClose={onClose} workspace={row.workspace} />}
		</div>
	);
}

function SessionTreeRow({
	row,
	onClose,
}: {
	readonly row: ChildRow;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const Mark = useComponent(SessionMark);
	const { status, reason } = childStatus(row);
	const name = row.name || t("untitledSession");
	const target = sessionTarget(row.workspace);
	const to = sessionCodingDestination();
	const href = links.href(target, to);

	return (
		<div className={styles.line} data-attention-home-rail-session={row.workspace}>
			<a
				className={styles.sessionLink}
				href={href}
				onClick={(event) => {
					if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
					event.preventDefault();
					onClose();
					links.open(target, to);
				}}
			>
				<span className={styles.name}>{name}</span>
			</a>
			<span className={styles.end}>
				{status !== "idle" && Mark !== undefined ? (
					<span className={styles.statusWrap}>
						<Mark reason={reason} status={status} />
					</span>
				) : row.presence.kind === "present" ? (
					<span className={styles.time}>
						<TimeAgo at={row.presence.touchedAt} />
					</span>
				) : null}
			</span>
		</div>
	);
}

function ArchiveFold({ root, onClose }: { readonly root: WorkspaceId; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState(false);

	return (
		<div className={styles.archiveWrap}>
			<div className={`${styles.line} ${styles.hasLead}`}>
				<span aria-hidden="true" className={styles.leadIcon}>
					<ArchiveIcon />
				</span>
				<button
					aria-expanded={open}
					className={styles.placeNameBtn}
					onClick={() => setOpen((prev) => !prev)}
					type="button"
				>
					<span className={styles.name}>{t("archive")}</span>
				</button>
				<span className={styles.end}>
					<span aria-hidden="true" className={`${styles.chevron} ${open ? styles.chevronOpen : styles.chevronClosed}`}>
						<KeyboardArrowDownIcon />
					</span>
				</span>
			</div>
			{open && <ArchivedList onClose={onClose} root={root} />}
		</div>
	);
}

function ArchivedList({ root, onClose }: { readonly root: WorkspaceId; readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const archived = useArchived(root);
	if (archived.kind === "loading") return <div className={styles.quiet}>{t("loading")}</div>;
	if (archived.kind !== "ready" || archived.rows.length === 0) {
		return <div className={styles.quiet}>{t("nothingHereYet")}</div>;
	}
	return (
		<div className={styles.level} style={{ "--rail-depth": 1 } as CSSProperties}>
			{archived.rows.map((row) => (
				<div className={`${styles.line} ${styles.hasLead}`} key={row.workspace}>
					<span aria-hidden="true" className={styles.leadIcon}>
						<FolderIcon />
					</span>
					<button
						className={styles.placeNameBtn}
						onClick={() => {
							onClose();
							navigate(homePath([], CodingApp));
						}}
						type="button"
					>
						<span className={`${styles.name} ${styles.archivedName}`}>{row.name || t("untitledSession")}</span>
					</button>
					<span className={styles.end} />
				</div>
			))}
		</div>
	);
}
