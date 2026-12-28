// The voice input plugin on the page: the mic button beside Send (the composer's `controls` slot) and the status chip
// under the composer's frame (the `below` slot), the person's preferences, and the settings thing's page. The chip owns
// the controller's lifetime (it never goes into a phone's More menu), shows the speech server's setup before anything
// is pressed, and shows voice mode's state and errors while it runs.

import { Field, IconButton, Meter, TextArea } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { MyPreferences } from "@earendil-works/pi-roam/v1/preferences";
import {
	CheckIcon,
	CloseIcon,
	ErrorLine,
	StopCircleIcon,
	SwitchRow,
	thingPage,
	useAction,
	useHeld,
	useMessages,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	preferenceView,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { type ComposerButtonProps, composerPart, WorkingMark } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
	PausePreference,
	PolishPreference,
	PolishWhenPreference,
	PromptPreference,
	VoiceInputSettingsKind,
	VoiceMode,
} from "./contract.ts";
import { controllerFor, type DictateSnapshot, type SetupState, whereKey } from "./lib/controller.ts";
import { MicIcon } from "./lib/icons.tsx";
import { messages } from "./messages.ts";
import { voiceInputPlugin } from "./plugin.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";
import styles from "./voice-input.module.css";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: voiceInputPlugin.id("dictate"), component: DictateButton });
	composerPart(self, { slot: "below", part: voiceInputPlugin.id("status"), component: DictateStatus });
	preferenceView(self, {
		preference: PolishPreference,
		title: messages.message("prefPolish"),
		group: messages.message("prefGroup"),
		description: messages.message("prefPolishHint"),
		component: PolishRow,
	});
	preferenceView(self, {
		preference: PolishWhenPreference,
		title: messages.message("prefPolishWhen"),
		group: messages.message("prefGroup"),
		description: messages.message("prefPolishWhenHint"),
		component: PolishWhenRow,
	});
	preferenceView(self, {
		preference: PromptPreference,
		title: messages.message("prefPrompt"),
		group: messages.message("prefGroup"),
		description: messages.message("prefPromptHint"),
		component: PromptRow,
	});
	preferenceView(self, {
		preference: PausePreference,
		title: messages.message("prefPause"),
		group: messages.message("prefGroup"),
		description: messages.message("prefPauseHint"),
		component: PauseRow,
	});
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

const PAUSES: readonly number[] = [0.5, 0.8, 1.2, 2];

/** The polish switch: the person's own, saved at once. */
function PolishRow(named: PreferenceControlProps) {
	const [polish, set] = usePreference(PolishPreference);
	const hold = useHeld(MyPreferences, { key: PolishPreference.name }, ["current"] as const);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	return (
		<>
			<SwitchRow
				checked={polish}
				label={named.label}
				description={named.description}
				disabled={action.pending}
				onChange={(on) => {
					void action.run((ctx) => set(on, ctx));
				}}
			/>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</>
	);
}

/** When polish runs: after each phrase, or once at the end. */
function PolishWhenRow(named: PreferenceControlProps) {
	const [when, set] = usePreference(PolishWhenPreference);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": PolishWhenPreference.name }}
			onPick={set}
			options={[
				{ value: "end", label: t("polishWhenEnd") },
				{ value: "utterance", label: t("polishWhenUtterance") },
			]}
			value={when}
			{...named}
		/>
	);
}

/** The polish prompt: a multi-line text saved when the field loses focus. */
function PromptRow(named: PreferenceControlProps) {
	const [prompt, set] = usePreference(PromptPreference);
	const hold = useHeld(MyPreferences, { key: PromptPreference.name }, ["current"] as const);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [text, setText] = useState(prompt);
	const shown = text === "" && prompt !== "" ? prompt : text;
	return (
		<li>
			<Field.Root>
				<Field.Label>{named.label}</Field.Label>
				<TextArea
					rows={6}
					value={shown}
					onValueChange={setText}
					onBlur={() => {
						const next = shown.trim();
						if (next !== prompt && next !== "") {
							void action.run((ctx) => set(next, ctx));
						}
					}}
				/>
				<Field.Description>{named.description}</Field.Description>
			</Field.Root>
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
		</li>
	);
}

/** The pause before an utterance ends: the person's own choice. */
function PauseRow(named: PreferenceControlProps) {
	const [pause, set] = usePreference(PausePreference);
	const { t } = useMessages(messages);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": PausePreference.name }}
			onPick={set}
			options={PAUSES.map((value) => ({ value, label: t("pauseSeconds", value) }))}
			value={pause}
			{...named}
		/>
	);
}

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

/** The composer's dictation controller, its snapshot, and the parts' insert, focus and preferences bound to it. */
function useDictation(where: MentionWhere, insert: ComposerButtonProps["insert"], focus: () => void) {
	const controller = controllerFor(whereKey(where), where.workspace);
	const coarse = useCoarsePointer();
	const [polish] = usePreference(PolishPreference);
	const [polishWhen] = usePreference(PolishWhenPreference);
	const [pause] = usePreference(PausePreference);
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
		controller.bind({
			insert: boundInsert,
			focus: boundFocus,
			polish,
			polishWhen,
			pauseMs: Math.round(pause * 1000),
		});
	}, [controller, boundInsert, boundFocus, polish, polishWhen, pause]);
	const snapshot: DictateSnapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
	return { controller, snapshot };
}

/** Holds the conversation's voice mode on its worker while the person's microphone listens. */
function VoiceModeHold({
	session,
	conversation,
	listening,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly listening: boolean;
}) {
	const params = useMemo(() => ({ session, conversation }), [session, conversation]);
	const hold = useHeld(VoiceMode, params, []);
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const set = hold.kind === "ready" ? hold.held.can.send?.set : undefined;
	useEffect(() => {
		if (set === undefined) return;
		void action.run((ctx) => set({ on: listening }, ctx));
	}, [set, listening, action]);
	return null;
}

/** The mic button beside Send. */
function DictateButton({ where, insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const { controller, snapshot } = useDictation(where, insert, focus);
	const { listening, busy, mode, failure } = snapshot;
	if (mode === "unknown" || mode === "none") return null;
	const label = listening
		? t("stop")
		: busy === "transcribing"
			? t("transcribing")
			: busy === "polishing"
				? t("improving")
				: failure !== undefined
					? t("retry")
					: t("dictate");
	return (
		<IconButton
			aria-label={label}
			title={label}
			data-voice-input="button"
			data-state={listening ? "listening" : (busy ?? (failure !== undefined ? "failed" : "off"))}
			hierarchy="tertiary"
			semantic={listening || failure !== undefined ? "negative" : "neutral"}
			onClick={() => controller.toggle()}
		>
			{listening ? <StopCircleIcon /> : failure !== undefined ? <WarningIcon /> : <MicIcon />}
		</IconButton>
	);
}

/** Why the speech server is not ready, in words; undefined while it is (or the browser's own recognizer runs). */
function setupLine(
	t: ReturnType<typeof useMessages<typeof messages>>["t"],
	mode: string,
	setup: SetupState,
): string | undefined {
	if (mode === "speech" || mode === "unknown" || mode === "none") return undefined;
	switch (setup.state) {
		case "ready":
		case "speech":
		case "unknown":
			return undefined;
		case "starting":
			return t("setupStarting");
		case "loading":
			return t("setupLoading");
		case "nomodel":
			return t("setupNoModel");
		case "unreachable":
			return t("setupUnreachable", setup.problem);
		case "misconfigured":
			return t("setupMisconfigured", setup.problem);
		case "failed":
			return t("setupFailed", setup.problem);
	}
}

/** The status chip under the composer's frame. */
function DictateStatus({ where, insert, focus }: ComposerButtonProps) {
	const { t } = useMessages(messages);
	const { controller, snapshot } = useDictation(where, insert, focus);
	const { listening, busy, level, mode, setup, failure, polish, keyReady, polishWhen, heard, flash } = snapshot;
	const hold =
		where.session !== undefined && where.conversation !== undefined ? (
			<VoiceModeHold session={where.session} conversation={where.conversation} listening={listening} />
		) : null;
	if (failure !== undefined) {
		const f = failure;
		const text = (() => {
			switch (f.key) {
				case "micUnavailable":
					return t("micUnavailable", f.detail);
				case "micUnsupported":
					return t("micUnsupported");
				case "noAudio":
					return t("noAudio");
				case "audioFailed":
					return t("audioFailed");
				case "serverUnreachable":
					return t("serverUnreachable");
				case "serverError":
					return t("serverError", f.status);
				case "badResponse":
					return t("badResponse");
				case "noSpeech":
					return t("noSpeech");
				case "speechFailed":
					return t("speechFailed", f.detail);
				case "speechSilent":
					return t("speechSilent");
				case "speechStart":
					return t("speechStart");
			}
		})();
		return (
			<>
				{hold}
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
			</>
		);
	}
	if (flash !== undefined) {
		const improved = flash === "improved";
		return (
			<>
				{hold}
				<div
					className={styles.status}
					data-voice-input="status"
					data-state={improved ? "flash-ok" : "flash-warn"}
					role="status"
				>
					{improved ? <CheckIcon className={styles.icon} /> : <WarningIcon className={styles.icon} />}
					<span className={styles.text}>{improved ? t("flashImproved") : t("flashPolishFailed")}</span>
				</div>
			</>
		);
	}
	if (listening) {
		const base = busy === "transcribing" ? t("transcribing") : busy === "polishing" ? t("improving") : t("listening");
		const label =
			busy === undefined && polish && keyReady && polishWhen === "end" && heard > 0
				? `${base} · ${t("phrases", heard)}`
				: base;
		return (
			<>
				{hold}
				<div className={styles.status} data-voice-input="status" data-state={busy ?? "listening"} role="status">
					{busy === undefined ? (
						<Meter.Root className={styles.meter} value={Math.min(1, level * 8)} max={1} aria-hidden>
							<Meter.Track className={styles.meterTrack}>
								<Meter.Indicator className={styles.meterIndicator} />
							</Meter.Track>
						</Meter.Root>
					) : (
						<WorkingMark working className={styles.mark} />
					)}
					<span className={styles.text}>{label}</span>
					<IconButton
						aria-label={t("cancel")}
						title={t("cancel")}
						hierarchy="tertiary"
						density="compact"
						onClick={() => controller.cancel()}
					>
						<CloseIcon />
					</IconButton>
				</div>
			</>
		);
	}
	if (busy !== undefined) {
		const label = busy === "transcribing" ? t("transcribing") : t("improving");
		return (
			<>
				{hold}
				<div className={styles.status} data-voice-input="status" data-state={busy} role="status">
					<WorkingMark working className={styles.mark} />
					<span className={styles.text}>{label}</span>
				</div>
			</>
		);
	}
	const line = setupLine(t, mode, setup);
	if (line !== undefined) {
		return (
			<>
				{hold}
				<div className={styles.status} data-voice-input="status" data-state="setup" role="status">
					<WarningIcon className={styles.icon} />
					<span className={styles.text}>{line}</span>
				</div>
			</>
		);
	}
	if (polish && !keyReady && mode !== "none") {
		return (
			<>
				{hold}
				<div className={styles.status} data-voice-input="status" data-state="nokey" role="status">
					<WarningIcon className={styles.icon} />
					<span className={styles.text}>{t("polishNoKey")}</span>
				</div>
			</>
		);
	}
	return hold;
}
