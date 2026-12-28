// The Quotas page: provider cards with their limit windows, a Refresh button, and the link to the settings thing that
// picks which providers show and their order. The server caches the snapshot for 10 minutes; a stale snapshot is
// served at once with `refreshing` set while it revalidates in the background, so the page polls only while an update
// is truly in flight.

import { PI_WORKSPACE, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	ErrorLine,
	MonitoringIcon,
	RefreshIcon,
	SettingsIcon,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authHeaders } from "./lib/auth.ts";
import { type PaceProjection, paceTooltip, projectPace } from "./lib/pace.ts";
import { hasReset, relTime, untilTime } from "./lib/time.ts";
import type { ProviderQuota, QuotasStateResponse, WindowQuota } from "./lib/types.ts";
import { LoadingStatus } from "./loading-status.tsx";
import { messages } from "./messages.ts";
import { STATE_PATH, workspaceRoute } from "./own.ts";
import styles from "./quotas.module.css";
import { SystemMetrics } from "./system-metrics.tsx";

const AUTO_REFRESH_MS = 10 * 60 * 1000;
const POLL_MS = 3000;
const POLL_LIMIT_MS = 45_000;

export function QuotasAppView({ path }: AppProps) {
	const workspace: WorkspaceId = path.at(-1)?.workspace ?? PI_WORKSPACE;
	return <QuotasPage workspace={workspace} />;
}

function QuotasPage({ workspace }: { readonly workspace: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const [state, setState] = useState<QuotasStateResponse | null>(null);
	const [loading, setLoading] = useState(true);
	const [refreshing, setRefreshing] = useState(false);
	const [error, setError] = useState("");
	const [now, setNow] = useState(() => Date.now());
	const syncRef = useRef<() => void>(() => {});

	const apply = useCallback((next: QuotasStateResponse) => {
		setState(next);
		setLoading(false);
		setError("");
	}, []);

	useEffect(() => {
		let dead = false;
		let timer: ReturnType<typeof setInterval> | null = null;
		const stop = () => {
			if (timer !== null) clearInterval(timer);
			timer = null;
			if (!dead) setRefreshing(false);
		};
		const fetchState = async (): Promise<QuotasStateResponse> => {
			const res = await fetch(workspaceRoute(STATE_PATH, workspace), {
				headers: { Accept: "application/json", ...authHeaders() },
			});
			if (!res.ok) throw new Error(`Could not load quotas (HTTP ${res.status})`);
			return (await res.json()) as QuotasStateResponse;
		};
		const round = (first: boolean) => {
			if (first) setRefreshing(true);
			fetchState()
				.then((next) => {
					if (dead) return;
					apply(next);
					if (next.snapshot.refreshing && timer === null) {
						const started = Date.now();
						timer = setInterval(() => {
							if (Date.now() - started > POLL_LIMIT_MS) {
								stop();
								return;
							}
							void fetchState()
								.then((again) => {
									if (dead) return;
									apply(again);
									if (!again.snapshot.refreshing) stop();
								})
								.catch(() => {});
						}, POLL_MS);
					} else if (!next.snapshot.refreshing) {
						setRefreshing(false);
					}
				})
				.catch((e: unknown) => {
					if (dead) return;
					setError(e instanceof Error ? e.message : String(e));
					setLoading(false);
					stop();
				});
		};
		syncRef.current = () => {
			if (timer === null) round(true);
		};
		round(true);
		const auto = setInterval(() => {
			if (timer === null) round(true);
		}, AUTO_REFRESH_MS);
		const clock = setInterval(() => setNow(Date.now()), 30_000);
		return () => {
			dead = true;
			clearInterval(auto);
			clearInterval(clock);
			stop();
		};
	}, [apply, workspace]);

	const snapshot = state?.snapshot;
	const visible = useMemo(() => {
		if (state === null) return [];
		return state.order
			.map((id) => state.snapshot.providers.find((p) => p.id === id))
			.filter((p): p is ProviderQuota => p !== undefined && state.enabled.includes(p.id));
	}, [state]);

	const openSettings = () => {
		if (state?.thing) {
			links.open({ kind: "thing", workspace, thing: state.thing as ThingId }, { kind: "settings" });
		}
	};

	const updatedAt = snapshot?.updated_at ?? "";

	return (
		<div className={styles.page}>
			<div className={styles.content}>
				<header className={styles.header}>
					<div className={styles.titleLeading}>
						<span aria-hidden="true" className={styles.titleIcon}>
							<MonitoringIcon />
						</span>
						<h1 className={styles.title}>{t("app")}</h1>
					</div>
					<div className={styles.actions}>
						<button
							type="button"
							className={styles.actionButton}
							onClick={() => syncRef.current()}
							disabled={refreshing || loading}
							data-quotas-refresh=""
						>
							<RefreshIcon />
							{t("refresh")}
						</button>
						{state?.thing ? (
							<button
								type="button"
								className={styles.actionButton}
								onClick={openSettings}
								data-quotas-settings=""
							>
								<SettingsIcon />
								{t("settings")}
							</button>
						) : null}
					</div>
				</header>

				<SystemMetrics />

				{updatedAt !== "" ? (
					<div className={styles.syncLine}>
						{refreshing && (snapshot?.providers.length ?? 0) > 0 ? (
							<LoadingStatus label={t("updating")} />
						) : (
							<span>{t("synced")}</span>
						)}
						<span>{relTime(updatedAt, now)}</span>
					</div>
				) : null}

				{error !== "" ? <ErrorLine text={error} /> : null}

				{state === null || (loading && snapshot === undefined) ? (
					<div className={styles.center}>
						<LoadingStatus label={loading ? t("querying") : t("loadingSettings")} />
					</div>
				) : visible.length === 0 ? (
					<div className={styles.empty}>
						<span aria-hidden="true" className={styles.emptyIcon}>
							<MonitoringIcon />
						</span>
						<span className={styles.emptyTitle}>{t("noProviders")}</span>
						<span className={styles.emptyHint}>{t("noProvidersHint")}</span>
						{state.thing ? (
							<button type="button" className={styles.actionButton} onClick={openSettings}>
								<SettingsIcon />
								{t("openSettings")}
							</button>
						) : null}
					</div>
				) : (
					<div className={styles.cards}>
						{visible.map((p) => (
							<ProviderCard key={p.id} provider={p} now={now} />
						))}
					</div>
				)}
			</div>
		</div>
	);
}

function windowRank(w: WindowQuota): number {
	const l = w.label.toLowerCase();
	// antigravity labels hourly windows "5h", without the word "hour"
	if (
		l.includes("session") ||
		l.includes("day") ||
		l.includes("hour") ||
		l.includes("interval") ||
		l.includes("5h")
	) {
		return 0;
	}
	if (l.includes("week")) return 1;
	return 2;
}

// Per-provider row orders beat windowRank: antigravity reads best with weekly and hourly windows interleaved.
const PREFERRED_WINDOW_ORDER: Record<string, string[]> = {
	antigravity: ["Gemini 5h", "Gemini weekly", "Claude/GPT 5h", "Claude/GPT weekly"],
};

function windowOrder(providerId: string, w: WindowQuota): number {
	const order = PREFERRED_WINDOW_ORDER[providerId];
	if (order === undefined) return windowRank(w);
	const i = order.indexOf(w.label);
	return i === -1 ? order.length + windowRank(w) : i;
}

function ProviderCard({ provider, now }: { readonly provider: ProviderQuota; readonly now: number }) {
	const { t } = useMessages(messages);
	const hasWindows = provider.windows.length > 0;
	const isError = Boolean(provider.error);
	const windows = [...provider.windows].sort((a, b) => windowOrder(provider.id, a) - windowOrder(provider.id, b));
	return (
		<section className={styles.card} data-quota-provider={provider.id}>
			<div className={styles.cardHead}>
				<div className={styles.cardTitleGroup}>
					<span className={styles.cardTitle}>{provider.name}</span>
					{provider.plan !== "" ? <span className={styles.planBadge}>{provider.plan}</span> : null}
				</div>
				{isError ? <span className={styles.errorBadge}>{t("unavailable")}</span> : null}
			</div>
			{isError ? <p className={styles.cardError}>{provider.error}</p> : null}
			{hasWindows ? (
				<div className={styles.windows}>
					{windows.map((w) => (
						<WindowRow key={w.label} window={w} now={now} />
					))}
				</div>
			) : null}
		</section>
	);
}

function WindowRow({ window, now }: { readonly window: WindowQuota; readonly now: number }) {
	const used = Math.min(Math.max(window.percent, 0), 100);
	// The whole row speaks "remaining": bar and number both start at 100 and drain as the window is consumed.
	const left = 100 - used;
	const pace = projectPace(window, now);
	const paceVisible = pace.severity === "close" || pace.severity === "runningOut" || pace.severity === "spent";
	// Bar color keys on pace when a projection exists: a fast burn warns before raw usage crosses static thresholds.
	const isHigh = pace.severity === "close" || (pace.severity === "level" && used >= 80);
	const isCritical =
		pace.severity === "runningOut" ||
		pace.severity === "spent" ||
		(pace.severity === "level" && used >= 95);
	const barClass = isCritical ? styles.barCritical : isHigh ? styles.barHigh : styles.barNormal;
	const valueClass = isCritical ? styles.valueCritical : isHigh ? styles.valueHigh : styles.value;
	const resetText = hasReset(window.resets_at) ? untilTime(window.resets_at, now) : "";
	const paceText = paceLabel(pace, now);
	// Even-pace position on the draining bar: the fill edge should sit on the tick when consumption rides at an even
	// rate; below it means burning fast.
	const tickPercent =
		paceVisible && pace.evenPacePercent !== null ? Math.min(99.5, Math.max(0.5, 100 - pace.evenPacePercent)) : null;
	return (
		<div className={styles.window}>
			<div className={styles.windowHead}>
				<span className={styles.windowLabel}>{window.label}</span>
				<div className={styles.windowNumbers}>
					{window.remaining ? <span className={styles.remaining}>{window.remaining}</span> : null}
					<span className={valueClass} data-quota-left={Math.round(left)}>
						{left.toFixed(0)}%
					</span>
				</div>
			</div>
			<div className={styles.track}>
				<div className={styles.trackFill}>
					<div className={`${styles.bar} ${barClass}`} style={{ width: `${left}%` }} />
				</div>
				{tickPercent !== null ? (
					<span aria-hidden="true" className={styles.tick} style={{ left: `${tickPercent}%` }} />
				) : null}
			</div>
			{paceText !== "" || resetText !== "" ? (
				<div className={styles.windowFoot}>
					{paceText !== "" ? (
						<span className={isCritical ? styles.paceCritical : styles.paceWarning}>{paceText}</span>
					) : null}
					{resetText !== "" ? <span className={styles.reset}>Resets {resetText}</span> : null}
				</div>
			) : null}
		</div>
	);
}

// paceLabel renders the same chip QuotaGauge shows next to the meter: a run-out countdown once the burn projects
// past 100, the spare margin on a close pace, and nothing on a healthy one.
function paceLabel(pace: PaceProjection, now: number): string {
	switch (pace.severity) {
		case "spent":
			return "Limit reached";
		case "runningOut":
			return pace.runOutAt !== null
				? `Limit ${untilTime(new Date(pace.runOutAt).toISOString(), now)}`
				: (paceTooltip(pace) ?? "");
		case "close": {
			const spare = Math.max(1, Math.round(100 - (pace.projectedUsedPercent ?? 100)));
			return `~${spare}% spare`;
		}
		default:
			return "";
	}
}
