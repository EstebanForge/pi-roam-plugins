// The voice input plugin on the page: a mic button beside Send (the composer's `controls` slot) and a status chip
// under the composer's frame (the `below` slot). The button toggles dictation; the chip shows the phase (listening with
// the mic's level, transcribing, improving) or a failure with Dismiss, and owns the controller's lifetime: it never goes
// into a phone's More menu, so a recording survives the button unmounting there.

import { IconButton, Meter } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { CloseIcon, StopCircleIcon, thingPage, useMessages, WarningIcon } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, composerPart, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { VoiceInputSettingsKind } from "./contract.ts";
import { controllerFor, type DictateSnapshot, whereKey } from "./lib/controller.ts";
import { MicIcon } from "./lib/icons.tsx";
import { messages } from "./messages.ts";
import { voiceInputPlugin } from "./plugin.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";
import styles from "./voice-input.module.css";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: voiceInputPlugin.id("dictate"), component: DictateButton });
	composerPart(self, { slot: "below", part: voiceInputPlugin.id("status"), component: DictateStatus });
	thingPage(self, VoiceInputSettingsKind, {
		title: messages.message("title"),
		icon: "keyboard",
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});

/** Whether the page is worked by touch: there the focus after a transcript would raise the keyboard unasked. */
function useCoarsePointer(): boolean {
	const [coarse, setCoarse] = useState<boolean>(
		() => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
	);
	useEffect(() => {
		if (typeof matchMedia !== "function") return;
		const query = matchMedia("(pointer: coarse)");
		const onChange = () => setCoarse(query.matches);
		query.addEventListener("change", onChange);
		return () => query.removeEventListener("change", onChange);
	}, []);
	return coarse;
}

/** The composer's dictation controller, its snapshot, and the parts' insert and focus bound to it. */
function useDictation(where: MentionWhere, insert: ComposerButtonProps["insert"], focus: () => void) {
	const controller = controllerFor(whereKey(where), where.workspace);
	const coarse = useCoarsePointer();
	const boundInsert = useCallback(
		(text: string) => {
			insert(text);
		},
		[insert],
	);
	const boundFocus = useCallback(() => {
		if (!coarse) focus();
	}, [coarse, focus]);
	useEffect(() => {
		controller.retain();
		return () => controller.release();
	}, [controller]);
	useEffect(() => {
		controller.bind({ insert: boundInsert, focus: boundFocus });
	}, [controller, boundInsert, boundFocus]);
	const snapshot: DictateSnapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
	return { controller, snapshot };
}

/** The mic button beside Send. */
function DictateButton({ where, insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const { controller, snapshot } = useDictation(where, insert, focus);
	const { phase, mode } = snapshot;
	if (mode === "unknown" || mode === "none") return null;
	const recording = phase.kind === "recording";
	const busy = phase.kind === "transcribing" || phase.kind === "polishing";
	const failed = phase.kind === "failed";
	const label = recording
		? t("stop")
		: phase.kind === "transcribing"
			? t("transcribing")
			: phase.kind === "polishing"
				? t("improving")
				: failed
					? t("retry")
					: t("dictate");
	return (
		<IconButton
			aria-label={label}
			title={label}
			data-voice-input="button"
			data-state={phase.kind}
			hierarchy="tertiary"
			semantic={recording || failed ? "negative" : "neutral"}
			disabled={busy}
			onClick={() => controller.toggle()}
		>
			{recording ? <StopCircleIcon /> : failed ? <WarningIcon /> : <MicIcon />}
		</IconButton>
	);
}

/** The status chip under the composer's frame: listening, transcribing, improving, or the failure with Dismiss. */
function DictateStatus({ where, insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const { controller, snapshot } = useDictation(where, insert, focus);
	const { phase, level } = snapshot;
	if (phase.kind === "off") return null;
	if (phase.kind === "failed") {
		const failure = phase.failure;
		const text = (() => {
			switch (failure.key) {
				case "micUnavailable":
					return t("micUnavailable", failure.detail);
				case "micUnsupported":
					return t("micUnsupported");
				case "noAudio":
					return t("noAudio");
				case "audioFailed":
					return t("audioFailed");
				case "serverUnreachable":
					return t("serverUnreachable");
				case "serverError":
					return t("serverError", failure.status);
				case "badResponse":
					return t("badResponse");
				case "noSpeech":
					return t("noSpeech");
				case "speechFailed":
					return t("speechFailed", failure.detail);
				case "speechSilent":
					return t("speechSilent");
				case "speechStart":
					return t("speechStart");
			}
		})();
		return (
			<div className={styles.status} data-voice-input="status" data-state="failed" role="status">
				<WarningIcon className={styles.icon} />
				<span className={styles.text}>{text}</span>
				<IconButton
					aria-label={t("dismiss")}
					title={t("dismiss")}
					hierarchy="tertiary"
					density="compact"
					onClick={() => controller.dismiss()}
				>
					<CloseIcon />
				</IconButton>
			</div>
		);
	}
	const label =
		phase.kind === "recording" ? t("listening") : phase.kind === "polishing" ? t("improving") : t("transcribing");
	return (
		<div className={styles.status} data-voice-input="status" data-state={phase.kind} role="status">
			{phase.kind === "recording" ? (
				<Meter.Root className={styles.meter} value={Math.min(1, level * 8)} max={1} aria-hidden>
					<Meter.Track className={styles.meterTrack}>
						<Meter.Indicator className={styles.meterIndicator} />
					</Meter.Track>
				</Meter.Root>
			) : (
				<WorkingMark working className={styles.mark} />
			)}
			<span className={styles.text}>{label}</span>
			{phase.kind === "recording" ? (
				<IconButton
					aria-label={t("cancel")}
					title={t("cancel")}
					hierarchy="tertiary"
					density="compact"
					onClick={() => controller.cancel()}
				>
					<CloseIcon />
				</IconButton>
			) : null}
		</div>
	);
}
