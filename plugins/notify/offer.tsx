// The one offer: a quiet line under the message box of the session that had something for the person while they were
// away. It never asks the browser by itself, and once answered it doesn't come again.
import { Button, IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type SessionId } from "@earendil-works/pi-roam/v1";
import type { SessionSummary } from "@earendil-works/pi-roam/v1/sessions";
import { CloseIcon, useMe, useMessages, useSelection } from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useState } from "react";
import { able, isBlocked } from "./browser.ts";
import { LatelySessions } from "./contract.ts";
import { BellIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./notify.module.css";
import { notifyPlugin } from "./plugin.ts";
import { AddSteps } from "./steps.tsx";
import { LEFT } from "./storage.ts";
import { rememberOffer, useDevice, useOffered, useTurning } from "./turned.ts";

const LIST = { workspace: PI_WORKSPACE, screen: notifyPlugin.id("offer") };

/** A phone or a tablet: at a desk Pi is there already, and its settings have the switch. */
const isHandheld = () => matchMedia("(pointer: coarse)").matches;

export function Offer({ where: { session } }: ComposerButtonProps) {
	const offered = useOffered();
	if (session === undefined || offered === "" || (offered !== null && offered !== session)) return null;
	if (!isHandheld() || able() === "no" || isBlocked()) return null;
	return offered === session ? <Line /> : <WaitsForReason session={session} />;
}

/** Makes the offer here once something came while the person was away. */
function WaitsForReason({ session }: { readonly session: SessionId }) {
	const found = useSelection(LatelySessions, LIST);
	const row = found.kind === "ready" ? found.rows.find((each) => (each.row as string) === session) : undefined;
	const answered = (row?.summary as SessionSummary | null | undefined)?.answeredAt ?? 0;
	const asks = row?.attention === "failed" || row?.attention === "needs-you";
	const at = asks ? row.touchedAt : answered;
	useEffect(() => {
		const left = Number(localStorage.getItem(LEFT) ?? Number.NaN);
		if (at > left) rememberOffer(session);
	}, [at, session]);
	return null;
}

function Line() {
	const { t } = useMessages(messages);
	const held = useDevice();
	const me = useMe();
	const turning = useTurning(held);
	const [steps, setSteps] = useState(false);
	if (held === undefined || held.data.on || me === undefined) return null;
	const press = async () => {
		if (able() === "add") setSteps(true);
		else if (me.kind === "person" && (await turning.turnOn(me.person))) rememberOffer("");
	};
	return (
		<>
			<div className={styles.offer} data-notify-offer="">
				<BellIcon />
				<span className={styles.said} data-failed={turning.error === undefined ? undefined : ""}>
					{turning.error ?? t("offer")}
				</span>
				<Button
					className={styles.on}
					data-notify-on=""
					hierarchy="tertiary"
					onClick={() => void press()}
					pending={turning.pending}
				>
					{t("turnOn")}
				</Button>
				<IconButton aria-label={t("notNow")} hierarchy="tertiary" onClick={() => rememberOffer("")}>
					<CloseIcon />
				</IconButton>
			</div>
			{steps ? <AddSteps onClose={() => setSteps(false)} /> : null}
		</>
	);
}
