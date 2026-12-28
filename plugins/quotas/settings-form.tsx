// The Quotas settings thing's page parts: its make form and its Settings part. The Settings part lists every supported
// provider with a drag handle, order arrows and a switch; each change is saved on the server at once (the choice lives
// in the thing, so it follows the person across devices).

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	CheckRow,
	ErrorLine,
	type MakeProps,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useMakeState,
} from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { QuotasSettingsKind, type SomeSettings } from "./contract.ts";
import { attachDragReorder } from "./lib/drag.ts";
import { cleanEnabled, cleanOrder, DEFAULT_SETTINGS } from "./lib/settings.ts";
import { SUPPORTED_PROVIDERS } from "./lib/types.ts";
import { messages } from "./messages.ts";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import styles from "./quotas.module.css";

/** What the Settings part reads. */
export const SETTINGS_READ = ["enabled", "order"] as const;

const PROVIDER_NAMES: ReadonlyMap<string, string> = new Map(SUPPORTED_PROVIDERS.map((p) => [p.id, p.name]));

type SaveStatus = "idle" | "saving" | "saved" | "error";

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState(() => ({
		enabled: cleanEnabled(props.prefill?.enabled ?? DEFAULT_SETTINGS.enabled),
		order: cleanOrder(props.prefill?.order ?? DEFAULT_SETTINGS.order),
	}));
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-quotas-make="">
			<RowNote>{t("settingsNote")}</RowNote>
			<RowList>
				{shown.order.map((id) => (
					<CheckRow
						key={id}
						checked={shown.enabled.includes(id)}
						label={PROVIDER_NAMES.get(id) ?? id}
						onChange={(on) =>
							setShown((now) => ({
								...now,
								enabled: on ? [...now.enabled, id] : now.enabled.filter((x) => x !== id),
							}))
						}
					/>
				))}
			</RowList>
		</div>
	);
}

/** The Settings part: the provider rows, each toggle or move saved at once. */
export function SettingsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof QuotasSettingsKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const set = readOnly ? undefined : held.can.edit?.set;
	const action = useAction(held);

	const [enabled, setEnabled] = useState<string[]>(held.data.enabled);
	const [order, setOrder] = useState<string[]>(held.data.order);
	const [status, setStatus] = useState<SaveStatus>("idle");
	const [dragging, setDragging] = useState<string | null>(null);

	const mountedRef = useRef(true);
	const enabledRef = useRef(enabled);
	const orderRef = useRef(order);
	const savingRef = useRef(false);
	const pendingRef = useRef<{ enabled: string[]; order: string[] } | undefined>(undefined);
	const lastSavedRef = useRef({ enabled: held.data.enabled, order: held.data.order });
	const draggingRef = useRef(false);
	const listRef = useRef<HTMLUListElement | null>(null);
	const cleanupRef = useRef<(() => void) | null>(null);
	enabledRef.current = enabled;
	orderRef.current = order;

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			cleanupRef.current?.();
		};
	}, []);

	// The thing's live values are the truth after a save or an edit elsewhere; keep the local copy in step unless a
	// save or a drag is in flight here.
	const storedKey = `${held.data.enabled.join(",")}|${held.data.order.join(",")}`;
	useEffect(() => {
		if (savingRef.current || pendingRef.current !== undefined || draggingRef.current) return;
		lastSavedRef.current = { enabled: held.data.enabled, order: held.data.order };
		enabledRef.current = held.data.enabled;
		orderRef.current = held.data.order;
		setEnabled(held.data.enabled);
		setOrder(held.data.order);
	}, [storedKey]);

	const runSave = (nextEnabled: string[], nextOrder: string[]) => {
		if (set === undefined) return;
		savingRef.current = true;
		setStatus("saving");
		void action
			.run((ctx: Context) => set({ enabled: nextEnabled, order: nextOrder }, ctx))
			.then((result) => {
				if (!mountedRef.current) return;
				if (result.kind === "failed") {
					savingRef.current = false;
					pendingRef.current = undefined;
					enabledRef.current = lastSavedRef.current.enabled;
					orderRef.current = lastSavedRef.current.order;
					setEnabled(lastSavedRef.current.enabled);
					setOrder(lastSavedRef.current.order);
					setStatus("error");
					return;
				}
				lastSavedRef.current = {
					enabled: cleanEnabled(nextEnabled),
					order: cleanOrder(nextOrder),
				};
				const pending = pendingRef.current;
				if (pending !== undefined) {
					pendingRef.current = undefined;
					runSave(pending.enabled, pending.order);
					return;
				}
				savingRef.current = false;
				setStatus("saved");
			});
	};

	const persist = (nextEnabled: string[], nextOrder: string[]) => {
		enabledRef.current = nextEnabled;
		orderRef.current = nextOrder;
		setEnabled(nextEnabled);
		setOrder(nextOrder);
		if (set === undefined) return;
		if (savingRef.current) {
			pendingRef.current = { enabled: nextEnabled, order: nextOrder };
			return;
		}
		runSave(nextEnabled, nextOrder);
	};

	const toggle = (id: string) => {
		const cur = enabledRef.current;
		const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
		persist(next, orderRef.current);
	};

	const move = (id: string, dir: -1 | 1) => {
		const cur = orderRef.current;
		const i = cur.indexOf(id);
		const j = i + dir;
		if (i < 0 || j < 0 || j >= cur.length) return;
		const next = [...cur];
		[next[i], next[j]] = [next[j]!, next[i]!];
		persist(enabledRef.current, next);
	};

	const startDrag = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
		if (set === undefined || readOnly) return;
		if (e.pointerType === "mouse" && e.button !== 0) return;
		if (draggingRef.current) return;
		const curOrder = orderRef.current;
		if (!curOrder.includes(id)) return;
		draggingRef.current = true;
		setDragging(id);
		cleanupRef.current = attachDragReorder({
			event: e,
			id,
			order: curOrder,
			list: listRef.current,
			rowSelector: "[data-quotas-row]",
			onReorder: (next) => {
				orderRef.current = next;
				setOrder(next);
			},
			onCommit: (finalOrder) => persist(enabledRef.current, finalOrder),
			onCancel: (baseOrder) => {
				orderRef.current = baseOrder;
				setOrder(baseOrder);
			},
			onFinish: () => {
				cleanupRef.current = null;
				draggingRef.current = false;
				if (mountedRef.current) setDragging(null);
			},
		});
	};

	const statusText =
		status === "saving" ? t("saving") : status === "saved" ? t("saved") : status === "error" ? t("saveFailed") : "";

	return (
		<div data-quotas-settings-part="">
			<RowNote>{t("settingsNote")}</RowNote>
			<ul
				ref={listRef}
				className={`${styles.settingsList} ${dragging !== null ? styles.settingsListDragging : ""}`}
				data-quotas-list=""
			>
				{order.map((id, i) => {
					const name = PROVIDER_NAMES.get(id) ?? id;
					const checked = enabled.includes(id);
					const isDragging = dragging === id;
					return (
						<li
							key={id}
							data-quotas-row=""
							className={`${styles.providerRow} ${isDragging ? styles.providerRowDragging : ""}`}
						>
							<button
								type="button"
								className={styles.dragHandle}
								aria-label={t("drag", name)}
								disabled={set === undefined}
								onPointerDown={(e) => startDrag(e, id)}
							>
								<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">
									<circle cx="3" cy="3" r="1.4" />
									<circle cx="7" cy="3" r="1.4" />
									<circle cx="3" cy="8" r="1.4" />
									<circle cx="7" cy="8" r="1.4" />
									<circle cx="3" cy="13" r="1.4" />
									<circle cx="7" cy="13" r="1.4" />
								</svg>
							</button>
							<span className={styles.providerName}>{name}</span>
							<div className={styles.rowButtons}>
								<button
									type="button"
									className={styles.orderButton}
									aria-label={t("moveUp", name)}
									disabled={set === undefined || i === 0}
									onClick={() => move(id, -1)}
								>
									<ArrowUpwardIcon />
								</button>
								<button
									type="button"
									className={styles.orderButton}
									aria-label={t("moveDown", name)}
									disabled={set === undefined || i === order.length - 1}
									onClick={() => move(id, 1)}
								>
									<ArrowDownwardIcon />
								</button>
								<button
									type="button"
									role="switch"
									aria-checked={checked}
									aria-label={t("showProvider", name)}
									className={`${styles.switch} ${checked ? styles.switchOn : ""}`}
									disabled={set === undefined}
									onClick={() => toggle(id)}
								>
									<span className={styles.switchKnob} />
								</button>
							</div>
						</li>
					);
				})}
			</ul>
			{statusText !== "" ? (
				<span
					className={`${styles.saveStatus} ${status === "error" ? styles.saveStatusError : ""}`}
					data-quotas-save-status={status}
				>
					{statusText}
				</span>
			) : null}
			<ErrorLine text={action.error} />
		</div>
	);
}
