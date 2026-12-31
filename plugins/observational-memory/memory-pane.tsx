// The Observational Memory Status pane, a side entry of a session view (`SessionParts`): shows live coverage,
// pending token lag, consolidation status, errors, reflections, and observations for the current conversation,
// and lets users with Send access trigger a non-blocking consolidation run on demand.

import { Button, Checkbox, EmptyState, IconButton, SelectionControlAndLabel, Tabs } from "@earendil-works/elanor-react";
import type { Context, SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	ErrorLine,
	NotAvailable,
	RefreshIcon,
	SearchField,
	useAction,
	useHeld,
	useMessages,
	type ViewRoute,
} from "@earendil-works/pi-roam/v1/web";
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions";
import { type SidePartProps, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	type ConsolidateReason,
	type ConsolidateResult,
	type MemoryError,
	type MemoryObservation,
	type MemoryReflection,
	type MemoryStatus,
	ObservationalMemory,
} from "./contract.ts";
import styles from "./memory-pane.module.css";
import { MEMORY_SECTIONS, type MemorySection } from "./memory-route.ts";
import { messages } from "./messages.ts";

const READ = ["tasks", "settingsRevision"] as const;

/** Settle delay after task-graph bursts before reloading status (matches Pi Roam's Session Info pane). */
const SETTLE_MS = 600;

const TAB_TITLES: Record<MemorySection, "tabOverview" | "tabReflections" | "tabObservations"> = {
	overview: "tabOverview",
	reflections: "tabReflections",
	observations: "tabObservations",
};

const ERROR_PHASE_KEYS: Record<
	MemoryError["phase"],
	"errorPhaseObserver" | "errorPhaseReflector" | "errorPhaseDropper" | "errorPhaseCatchUp"
> = {
	observer: "errorPhaseObserver",
	reflector: "errorPhaseReflector",
	dropper: "errorPhaseDropper",
	catch_up: "errorPhaseCatchUp",
};

const RELEVANCE_KEYS: Record<
	MemoryObservation["relevance"],
	"relevanceLow" | "relevanceMedium" | "relevanceHigh" | "relevanceCritical"
> = {
	low: "relevanceLow",
	medium: "relevanceMedium",
	high: "relevanceHigh",
	critical: "relevanceCritical",
};

const RUN_REASON_KEYS: Record<
	ConsolidateReason,
	| "runStarted"
	| "runPassive"
	| "runSubagent"
	| "runAlreadyRunning"
	| "runNothingPending"
	| "runNotReady"
	| "runClosing"
> = {
	started: "runStarted",
	passive: "runPassive",
	subagent: "runSubagent",
	already_running: "runAlreadyRunning",
	nothing_pending: "runNothingPending",
	not_ready: "runNotReady",
	closing: "runClosing",
};

/**
 * The pane's reload tick: settles `SETTLE_MS` after the task graph stops bursting, and moves immediately when
 * settings change or the person presses Refresh.
 */
function useSettledTick(tasks: unknown, settingsRevision: number, refresh: number): number {
	const [taskTick, setTaskTick] = useState(0);
	const first = useRef(true);
	useEffect(() => {
		void tasks;
		if (first.current) {
			first.current = false;
			return;
		}
		const timer = setTimeout(() => setTaskTick((n) => n + 1), SETTLE_MS);
		return () => clearTimeout(timer);
	}, [tasks]);
	return taskTick + settingsRevision + refresh;
}

/** The pane for session `session` bound to `conversation`. */
export function MemoryPaneView({ session, conversation, route }: SidePartProps<MemorySection>) {
	return (
		<MemoryPaneBody conversation={conversation} key={`${session}:${conversation}`} route={route} session={session} />
	);
}

function MemoryPaneBody({
	session,
	conversation,
	route,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly route: ViewRoute<MemorySection>;
}) {
	const { t } = useMessages(messages);
	const params = useMemo(() => ({ session }), [session]);
	const hold = useHeld(ObservationalMemory, params, READ);

	switch (hold.kind) {
		case "loading":
			return (
				<div className={styles.pane} data-memory-pane="loading">
					<output className={styles.loading}>
						<WorkingMark working />
						<span>{t("loading")}</span>
					</output>
				</div>
			);
		case "unavailable":
			return (
				<div className={styles.pane} data-memory-pane="unavailable">
					<div className={styles.body}>
						<NotAvailable />
						<p className={styles.note}>{hold.why ?? t("noAccess")}</p>
					</div>
				</div>
			);
		case "failed":
			return (
				<div className={styles.pane} data-memory-pane="failed">
					<div className={styles.body}>
						<ErrorLine text={hold.error} />
					</div>
				</div>
			);
		case "ready": {
			const canRead = hold.held.can.read;
			if (canRead === undefined) {
				return (
					<div className={styles.pane} data-memory-pane="denied">
						<div className={styles.body}>
							<NotAvailable />
							<p className={styles.note}>{t("noAccess")}</p>
						</div>
					</div>
				);
			}
			return (
				<MemoryPaneContent
					consolidate={hold.held.can.send?.consolidate}
					conversation={conversation}
					held={hold.held}
					readStatus={canRead.status}
					route={route}
					settingsRevision={hold.held.data.settingsRevision}
					tasks={hold.held.data.tasks}
				/>
			);
		}
	}
}

function MemoryPaneContent({
	conversation,
	held,
	readStatus,
	consolidate,
	route,
	settingsRevision,
	tasks,
}: {
	readonly conversation: ConversationKey;
	readonly held: Parameters<typeof useAction>[0];
	readonly readStatus: (
		args: { conversation: ConversationKey; includeEntries?: boolean },
		context: Context,
	) => Promise<MemoryStatus>;
	readonly consolidate:
		| ((args: { conversation: ConversationKey }, context: Context) => Promise<ConsolidateResult>)
		| undefined;
	readonly route: ViewRoute<MemorySection>;
	readonly settingsRevision: number;
	readonly tasks: unknown;
}) {
	const { t } = useMessages(messages);
	const section = route.value;
	const includeEntries = section !== "overview";
	const [refreshCount, setRefreshCount] = useState(0);
	const [status, setStatus] = useState<MemoryStatus | undefined>(undefined);
	const [filter, setFilter] = useState("");
	const [showDropped, setShowDropped] = useState(false);
	const [runReason, setRunReason] = useState<ConsolidateReason | undefined>(undefined);
	const loadAction = useAction(held);
	const runAction = useAction(held);
	const tick = useSettledTick(tasks, settingsRevision, refreshCount);

	useEffect(() => {
		let current = true;
		void tick;
		void loadAction
			.overlap((ctx) => readStatus({ conversation, includeEntries }, ctx))
			.then((answer) => {
				if (current && answer.kind === "done") setStatus(answer.value);
			});
		return () => {
			current = false;
		};
	}, [conversation, includeEntries, readStatus, tick, loadAction.overlap]);

	const canTrigger =
		consolidate !== undefined &&
		status !== undefined &&
		!status.passive &&
		!status.subagent &&
		!status.consolidating;

	const needle = filter.trim().toLowerCase();
	const filteredReflections = useMemo(() => {
		if (status === undefined) return [];
		if (needle === "") return [...status.reflections].reverse();
		return status.reflections
			.filter((r) => r.id.toLowerCase().includes(needle) || r.content.toLowerCase().includes(needle))
			.reverse();
	}, [status, needle]);

	const filteredObservations = useMemo(() => {
		if (status === undefined) return [];
		return status.observations
			.filter((obs) => showDropped || !obs.dropped)
			.filter(
				(obs) =>
					needle === "" || obs.id.toLowerCase().includes(needle) || obs.content.toLowerCase().includes(needle),
			)
			.reverse();
	}, [status, needle, showDropped]);

	const activeErrors = status?.errors.length ? status.errors : status?.lastError ? [status.lastError] : [];
	const observationsEmptyText =
		needle !== ""
			? t("emptyFilter")
			: status !== undefined && status.activeObservationCount === 0 && status.droppedObservationCount > 0 && !showDropped
				? t("emptyObservationsAllDropped")
				: t("emptyObservations");

	return (
		<div className={styles.pane} data-memory-pane={section}>
			<div className={styles.toolbar}>
				<Tabs.Root
					className={styles.tabs}
					onValueChange={(next) => {
						if ((MEMORY_SECTIONS as readonly string[]).includes(next)) {
							route.go(next as MemorySection);
						}
					}}
					value={section}
				>
					<Tabs.List aria-label={t("tabs")}>
						{MEMORY_SECTIONS.map((each) => (
							<Tabs.Tab data-memory-tab={each} key={each} value={each}>
								{t(TAB_TITLES[each])}
							</Tabs.Tab>
						))}
						<Tabs.Indicator />
					</Tabs.List>
				</Tabs.Root>
				<div className={styles.barEnd}>
					{consolidate !== undefined ? (
						<Button
							density="compact"
							disabled={!canTrigger || runAction.pending}
							hierarchy="secondary"
							onClick={() => {
								setRunReason(undefined);
								void runAction
									.run((ctx) => consolidate({ conversation }, ctx))
									.then((answer) => {
										if (answer.kind === "done") {
											setRunReason(answer.value.reason);
											setRefreshCount((prev) => prev + 1);
										}
									});
							}}
							pending={runAction.pending || Boolean(status?.consolidating)}
						>
							{t("runNow")}
						</Button>
					) : null}
					<IconButton
						aria-label={t("refresh")}
						density="compact"
						hierarchy="tertiary"
						onClick={() => {
							setRunReason(undefined);
							setRefreshCount((prev) => prev + 1);
						}}
					>
						<RefreshIcon />
					</IconButton>
				</div>
			</div>

			{status !== undefined ? (
				<div className={styles.statusBar}>
					<span className={styles.statusGroup}>
						<span className={`${styles.badge} ${status.passive || status.subagent ? "" : styles.badgeActive}`}>
							{status.subagent ? t("modeSubagent") : status.passive ? t("modePassive") : t("modeActive")}
						</span>
						<span className={styles.mono}>{status.model !== "" ? status.model : t("modelSession")}</span>
					</span>
					{status.consolidating ? (
						<output className={styles.statusGroup}>
							<WorkingMark working />
							<span>{t("running")}</span>
						</output>
					) : runReason !== undefined ? (
						<output className={styles.note}>{t(RUN_REASON_KEYS[runReason])}</output>
					) : null}
				</div>
			) : null}

			{section !== "overview" && status !== undefined && !status.subagent ? (
				<div className={styles.filterBar}>
					<div className={styles.filterInput}>
						<SearchField
							autoFocus={false}
							onChange={setFilter}
							placeholder={t("filterPlaceholder")}
							value={filter}
						/>
					</div>
					{section === "observations" ? (
						<SelectionControlAndLabel
							control={
								<Checkbox.Root checked={showDropped} onCheckedChange={(checked) => setShowDropped(Boolean(checked))}>
									<Checkbox.Indicator />
								</Checkbox.Root>
							}
						>
							{t("showDropped")}
						</SelectionControlAndLabel>
					) : null}
				</div>
			) : null}

			<div className={styles.body} data-selectable="">
				{runAction.error !== undefined ? <ErrorLine text={runAction.error} /> : null}
				{loadAction.error !== undefined ? <ErrorLine text={loadAction.error} /> : null}
				{status === undefined ? (
					loadAction.error === undefined ? (
						<output className={styles.loading}>
							<WorkingMark working />
							<span>{t("loading")}</span>
						</output>
					) : null
				) : status.subagent ? (
					<EmptyNote text={t("subagentNote")} />
				) : (
					<>
						{status.passive ? <p className={styles.note}>{t("passiveNote")}</p> : null}
						{activeErrors.length > 0 ? <ErrorsSection errors={activeErrors} /> : null}
						{section === "overview" ? (
							<OverviewSection status={status} />
						) : section === "reflections" ? (
							<>
								{status.reflectionsTruncated ? <p className={styles.note}>{t("truncatedEntriesNote")}</p> : null}
								<ReflectionsList
									empty={needle !== "" ? t("emptyFilter") : t("emptyReflections")}
									items={filteredReflections}
								/>
							</>
						) : (
							<>
								{status.observationsTruncated ? <p className={styles.note}>{t("truncatedEntriesNote")}</p> : null}
								<ObservationsList empty={observationsEmptyText} items={filteredObservations} />
							</>
						)}
					</>
				)}
			</div>
		</div>
	);
}

function ErrorsSection({ errors }: { readonly errors: readonly MemoryError[] }) {
	const { t } = useMessages(messages);
	return (
		<section className={styles.block} data-memory-error="">
			{errors.map((error) => (
				<div className={styles.errorItem} key={error.phase}>
					<div className={styles.errorHeader}>
						<h3 className={styles.heading}>{t(ERROR_PHASE_KEYS[error.phase])}</h3>
						<span className={styles.note}>
							<TimeAgo at={error.at} />
						</span>
					</div>
					<ErrorLine text={error.message} />
				</div>
			))}
		</section>
	);
}

function OverviewSection({ status }: { readonly status: MemoryStatus }) {
	const { t } = useMessages(messages);
	const recentReflections = status.reflections.slice(-3).reverse();
	const recentObservations = status.observations
		.filter((obs) => !obs.dropped)
		.slice(-5)
		.reverse();

	return (
		<>
			<section className={styles.figures} data-memory-figures="">
				<div className={styles.figure}>
					<span className={styles.figureLabel}>{t("metricReflections")}</span>
					<span className={styles.figureValue}>{t("count", status.reflectionCount)}</span>
					<span className={styles.figureSub}>{t("tokensCount", status.reflectionTokens)}</span>
				</div>
				<div className={styles.figure}>
					<span className={styles.figureLabel}>{t("metricActiveObs")}</span>
					<span className={styles.figureValue}>{t("count", status.activeObservationCount)}</span>
					<span className={styles.figureSub}>
						{t("metricDroppedObs")}: {t("count", status.droppedObservationCount)}
					</span>
				</div>
				<div className={styles.figure}>
					<span className={styles.figureLabel}>{t("metricPool")}</span>
					<span className={styles.figureValue}>{t("tokensCount", status.activePoolTokens)}</span>
					<span className={styles.figureSub}>/ {t("tokensCount", status.observationsPoolMaxTokens)}</span>
				</div>
				<div className={styles.figure}>
					<span className={styles.figureLabel}>{t("metricObserveLag")}</span>
					<span className={styles.figureValue}>{t("tokensCount", status.pendingObserveTokens)}</span>
					<span className={styles.figureSub}>/ {t("tokensCount", status.observeAfterTokens)}</span>
				</div>
				<div className={styles.figure}>
					<span className={styles.figureLabel}>{t("metricReflectLag")}</span>
					<span className={styles.figureValue}>{t("tokensCount", status.pendingReflectTokens)}</span>
					<span className={styles.figureSub}>/ {t("tokensCount", status.reflectAfterTokens)}</span>
				</div>
			</section>

			<section className={styles.block}>
				<h3 className={styles.heading}>{t("coverageHeading")}</h3>
				<dl className={styles.pairs}>
					<dt>{t("coverageObservedThrough")}</dt>
					<dd>{status.observationCoverage > 0 ? `#${t("count", status.observationCoverage)}` : t("coverageNone")}</dd>
					<dt>{t("coverageReflectedThrough")}</dt>
					<dd>{status.reflectionCoverage > 0 ? `#${t("count", status.reflectionCoverage)}` : t("coverageNone")}</dd>
					<dt>{t("coveragePoolCap")}</dt>
					<dd>
						{t("tokensCount", status.observationsPoolMaxTokens)} /{" "}
						{t("tokensCount", status.observationsPoolTargetTokens)}
					</dd>
					<dt>{t("coverageLastUpdated")}</dt>
					<dd>{status.lastUpdatedAt !== null ? <TimeAgo at={status.lastUpdatedAt} /> : t("coverageNone")}</dd>
				</dl>
			</section>

			{recentReflections.length > 0 ? (
				<section className={styles.block}>
					<h3 className={styles.heading}>{t("recentReflections")}</h3>
					<ReflectionsList empty={t("emptyReflections")} items={recentReflections} />
				</section>
			) : null}

			{recentObservations.length > 0 ? (
				<section className={styles.block}>
					<h3 className={styles.heading}>{t("recentObservations")}</h3>
					<ObservationsList empty={t("emptyObservations")} items={recentObservations} />
				</section>
			) : null}
		</>
	);
}

function EmptyNote({ text }: { readonly text: string }) {
	return (
		<EmptyState.Root>
			<EmptyState.Body>
				<EmptyState.Copy>
					<EmptyState.Description>{text}</EmptyState.Description>
				</EmptyState.Copy>
			</EmptyState.Body>
		</EmptyState.Root>
	);
}

function ReflectionsList({ items, empty }: { readonly items: readonly MemoryReflection[]; readonly empty: string }) {
	const { t } = useMessages(messages);
	if (items.length === 0) return <EmptyNote text={empty} />;
	return (
		<ul className={styles.list}>
			{items.map((reflection) => (
				<li className={styles.item} key={reflection.id}>
					<div className={styles.itemMeta}>
						<span className={styles.mono}>[{reflection.id}]</span>
						<span className={styles.badge}>{t("supportsLabel", reflection.supportingObservationIds.length)}</span>
					</div>
					<p className={styles.itemText}>{reflection.content}</p>
				</li>
			))}
		</ul>
	);
}

function relevanceBadgeClass(relevance: MemoryObservation["relevance"]): string {
	if (relevance === "critical") return `${styles.badge} ${styles.badgeCritical}`;
	if (relevance === "high") return `${styles.badge} ${styles.badgeHigh}`;
	return styles.badge;
}

function ObservationsList({ items, empty }: { readonly items: readonly MemoryObservation[]; readonly empty: string }) {
	const { t } = useMessages(messages);
	if (items.length === 0) return <EmptyNote text={empty} />;
	return (
		<ul className={styles.list}>
			{items.map((observation) => (
				<li
					className={observation.dropped ? `${styles.item} ${styles.itemDropped}` : styles.item}
					key={observation.id}
				>
					<div className={styles.itemMeta}>
						<span className={styles.mono}>[{observation.id}]</span>
						<span>{observation.timestamp}</span>
						<span className={relevanceBadgeClass(observation.relevance)}>
							{t(RELEVANCE_KEYS[observation.relevance])}
						</span>
						<span className={styles.badge}>{t("sourcesLabel", observation.sourceEntryIds.length)}</span>
						{observation.dropped ? <span className={styles.badge}>{t("droppedBadge")}</span> : null}
					</div>
					<p className={styles.itemText}>{observation.content}</p>
				</li>
			))}
		</ul>
	);
}
