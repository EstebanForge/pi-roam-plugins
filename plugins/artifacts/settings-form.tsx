// The Artifacts settings thing's page parts: its make form and its Settings part. The draw-in-chat switch saves at once.

import { Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	type Owned,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULTS } from "./config.ts";
import type { ArtifactsSettings, ArtifactsSettingsKind, SomeArtifactsSettings } from "./contract.ts";

/** What the Settings part reads. */
export const SETTINGS_READ = ["drawInChat"] as const;

const NOTE =
	"Artifacts are pages, files and links the agent declares for you to keep: they open in the Artifacts panel beside the chat. Drawings in answers are live cards, tables, charts and small tools drawn right in the reply.";

const DRAW_IN_CHAT_DESCRIPTION =
	"Let the agent draw in its answers with openui-lang blocks (cards, tables, charts, drawings, forms and small tools). Off by default: the agent declares artifacts and can still show pictures and films from file paths. Drawings in answers are not kept; artifacts are.";

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeArtifactsSettings>) {
	const [shown, setShown] = useState<ArtifactsSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(props.onState, () => ({ kind: "ready", input: shown }), [shown]);
	return (
		<div data-artifacts-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<CheckRow
					checked={shown.drawInChat}
					label="Draw in answers"
					description={DRAW_IN_CHAT_DESCRIPTION}
					onChange={(on) => setShown({ ...shown, drawInChat: on })}
				/>
			</RowList>
		</div>
	);
}

/** The Settings part: the note and the draw-in-answers switch, saved at once. */
export function SettingsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ArtifactsSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<DrawInChatRow
					key={`drawInChat:${String(data.drawInChat)}`}
					checked={data.drawInChat}
					held={held}
					save={set === undefined ? undefined : (on, ctx) => set({ drawInChat: on }, ctx)}
				/>
			</RowList>
		</Stack>
	);
}

function DrawInChatRow({
	checked,
	held,
	save,
}: {
	readonly checked: boolean;
	readonly held: Owned;
	readonly save: ((on: boolean, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	return (
		<>
			<SwitchRow
				checked={checked}
				label="Draw in answers"
				description={DRAW_IN_CHAT_DESCRIPTION}
				disabled={action.pending}
				onChange={save === undefined ? undefined : (on) => action.run((ctx) => save(on, ctx))}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
