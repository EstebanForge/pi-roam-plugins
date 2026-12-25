// The CodeGraph settings thing's page parts: its make form and its Settings part. The autoIndex switch saves at once.

import type { Context } from "@earendil-works/pi-roam/v1";
import { Stack } from "@earendil-works/elanor-react";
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
import { DEFAULTS, type CodeGraphSettings } from "./config.ts";
import { CodeGraphSettingsKind, type SomeSettings } from "./contract.ts";

/** What the Settings part reads. */
export const SETTINGS_READ = ["autoIndex"] as const;

const NOTE =
	"CodeGraph answers structural code questions from a local index of the workspace. An existing index is always kept fresh (sync on drift, rebuild on corruption); the switch only controls creating an index where none exists.";

const AUTO_INDEX_DESCRIPTION =
	"Create the .codegraph index automatically in folders that don't have one, on the first request of a session. Off by default. Existing indexes are always kept fresh regardless. codegraph_reindex with action init indexes a folder on demand.";

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<CodeGraphSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-codegraph-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<CheckRow checked={shown.autoIndex} label="Auto-index on startup" description={AUTO_INDEX_DESCRIPTION} onChange={(on) => setShown({ ...shown, autoIndex: on })} />
			</RowList>
		</div>
	);
}

/** The Settings part: the note and the auto-index switch, saved at once. */
export function SettingsSettings({ held, readOnly }: ThingSettingsProps<typeof CodeGraphSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<AutoIndexRow
					key={`autoIndex:${String(data.autoIndex)}`}
					checked={data.autoIndex}
					held={held}
					save={set === undefined ? undefined : (on, ctx) => set({ autoIndex: on }, ctx)}
				/>
			</RowList>
		</Stack>
	);
}

function AutoIndexRow({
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
				label="Auto-index on startup"
				description={AUTO_INDEX_DESCRIPTION}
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
