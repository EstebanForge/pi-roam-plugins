// Notifications among the person's own preferences: this browser's switch, and how they are told on all of theirs.
import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	SwitchRow,
	useAction,
	useMe,
	useMessages,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { type PreferenceControlProps, usePreference } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useReducer, useState } from "react";
import { able, isAndroidWebView, isBlocked, isIosApp } from "./browser.ts";
import { Choices } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./notify.module.css";
import { AddSteps } from "./steps.tsx";
import { useDevice, useTurning } from "./turned.ts";

const INFO = ["info"] as const;

/** Whether the person has no role on Pi itself: what waits is watched for in all of it (`watch.ts`), so nothing reaches them. */
function useIsGuest(): boolean {
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	return pi.kind === "unavailable" || (pi.kind === "ready" && !pi.held.data.info.present);
}

export function NotifyRows({ label }: PreferenceControlProps) {
	const { t } = useMessages(messages);
	const held = useDevice();
	const me = useMe();
	const turning = useTurning(held);
	const [choices, setChoices] = usePreference(Choices);
	const saving = useAction();
	const [steps, setSteps] = useState(false);
	// Back from the system's settings, where permission may have changed.
	const [, refresh] = useReducer((n: number) => n + 1, 0);
	useEffect(() => {
		const look = () => refresh();
		document.addEventListener("visibilitychange", look);
		window.addEventListener("focus", look);
		return () => {
			document.removeEventListener("visibilitychange", look);
			window.removeEventListener("focus", look);
		};
	}, []);
	const can = able();
	const guest = useIsGuest() ? t("deviceGuest") : undefined;
	const on = held?.data.on === true && can === "yes" && !isBlocked();
	const set = (change: Partial<Choices>) => void saving.overlap((ctx) => setChoices({ ...choices, ...change }, ctx));
	const turn = (to: boolean) => {
		if (!to) void turning.turnOff();
		else if (me?.kind === "person") void turning.turnOn(me.person);
	};
	const { quiet } = choices;
	const time = (at: "from" | "to") => (
		<input
			aria-label={t(at)}
			className={styles.time}
			data-notify-time={at}
			onChange={({ target }) => {
				if (target.value !== "") set({ quiet: { ...quiet, [at]: target.value.slice(0, 5) } });
			}}
			type="time"
			value={quiet[at]}
		/>
	);
	return (
		<>
			{can === "add" ? (
				<ValueRow
					data={{ "data-notify-device": "" }}
					description={guest ?? t("deviceAdd")}
					label={label}
					onChoose={() => setSteps(true)}
				/>
			) : (
				<SwitchRow
					checked={on}
					data={{ "data-notify-device": "" }}
					description={
						guest ??
						(can === "no"
							? isIosApp()
								? t("deviceIosApp")
								: isAndroidWebView()
									? t("deviceAppOld")
									: t("deviceNone")
							: isBlocked()
								? t("deviceDenied")
								: undefined)
					}
					disabled={can === "no" || held === undefined || turning.pending || (isBlocked() && !on)}
					label={label}
					onChange={turn}
				/>
			)}
			{turning.error === undefined ? null : (
				<li className={styles.failure}>
					<ErrorLine text={turning.error} />
				</li>
			)}
			<SwitchRow
				checked={choices.done}
				data={{ "data-notify-done": "" }}
				label={t("done")}
				onChange={(done) => set({ done })}
			/>
			<SwitchRow
				checked={choices.words}
				data={{ "data-notify-words": "" }}
				label={t("words")}
				onChange={(words) => set({ words })}
			/>
			<SwitchRow
				checked={quiet.on}
				data={{ "data-notify-quiet": "" }}
				label={t("quiet")}
				onChange={(is) => set({ quiet: { ...quiet, on: is } })}
			/>
			{quiet.on ? (
				<>
					<ValueRow control={time("from")} label={t("from")} />
					<ValueRow control={time("to")} label={t("to")} />
				</>
			) : null}
			{saving.error === undefined ? null : (
				<li className={styles.failure}>
					<ErrorLine text={saving.error} />
				</li>
			)}
			{steps ? <AddSteps onClose={() => setSteps(false)} /> : null}
		</>
	);
}
