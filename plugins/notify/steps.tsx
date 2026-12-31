// The iPhone's way to notifications: Pi goes on the Home Screen first, and starts there signed out. What Safari shows,
// and what Pi says once it is there.
import { Button } from "@earendil-works/elanor-react";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import {
	CheckIcon,
	ChoiceRow,
	ErrorLine,
	LinkIcon,
	RowList,
	RowSheet,
	useHeld,
	useMe,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { BellIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import styles from "./notify.module.css";
import { useDevice, useTurning } from "./turned.ts";

const NO_READ = [] as const;

const One = () => <span className={styles.number}>1</span>;
const Two = () => <span className={styles.number}>2</span>;

export function AddSteps({ onClose }: { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const hold = useHeld(MySignIns, {}, NO_READ);
	const linkDevice = hold.kind === "ready" ? hold.held.plain.linkDevice : undefined;
	const [copied, setCopied] = useState<"yes" | "no">();
	const copy = async () => {
		if (linkDevice === undefined) return;
		const link = linkDevice({ origin: location.origin }, BACKGROUND_CONTEXT).then(({ url }) => url);
		try {
			// Safari lets a page write only right after a press: it is given the link before it is there.
			const text = link.then((url) => new Blob([url], { type: "text/plain" }));
			await navigator.clipboard.write([new ClipboardItem({ "text/plain": text })]);
			setCopied("yes");
		} catch {
			setCopied("no");
		}
	};
	return (
		<RowSheet
			data={{ "data-notify-steps": "" }}
			Icon={BellIcon}
			line={t("addWhy")}
			onClose={onClose}
			title={t("addTitle")}
		>
			{() => (
				<div className={styles.steps}>
					<RowList>
						<ChoiceRow description={t("addFirstHow")} Icon={One} name={t("addFirst")} />
						<ChoiceRow description={t("addSecondHow")} Icon={Two} name={t("addSecond")} />
					</RowList>
					<Button
						className={styles.wide}
						data-notify-copy=""
						disabled={linkDevice === undefined}
						onClick={() => void copy()}
						hierarchy="primary"
					>
						{copied === "yes" ? <CheckIcon /> : <LinkIcon />}
						{t(copied === "yes" ? "copied" : "copyLink")}
					</Button>
					<ErrorLine text={copied === "no" ? t("copyFailed") : undefined} />
				</div>
			)}
		</RowSheet>
	);
}

export function Welcome({ onClose }: { readonly onClose: () => void }) {
	const { t } = useMessages(messages);
	const held = useDevice();
	const turning = useTurning(held);
	const me = useMe();
	return (
		<RowSheet
			data={{ "data-notify-welcome": "" }}
			Icon={BellIcon}
			line={t("welcome")}
			onClose={onClose}
			title={t("welcomeTitle")}
		>
			{({ close }) => (
				<div className={styles.steps}>
					<Button
						className={styles.wide}
						data-notify-on=""
						disabled={held === undefined || me === undefined}
						hierarchy="primary"
						onClick={async () => {
							if (me?.kind === "person" && (await turning.turnOn(me.person))) close();
						}}
						pending={turning.pending}
					>
						{t("turnOn")}
					</Button>
					<ErrorLine text={turning.error} />
				</div>
			)}
		</RowSheet>
	);
}
