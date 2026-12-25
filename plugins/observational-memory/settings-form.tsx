// The Observational memory settings thing's page parts: its make form and its Settings part. Numbers are typed in
// place and saved on Enter; the passive switch saves at once; the model is `provider/id` (empty: the session's model).

import type { Context } from "@earendil-works/pi-roam/v1";
import { Stack } from "@earendil-works/elanor-react";
import {
	CheckRow,
	ErrorLine,
	InputRow,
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
import { DEFAULTS, type ObservationalSettings } from "./config.ts";
import { ObservationalSettingsKind, type SomeSettings } from "./contract.ts";

/** What the Settings part reads. */
export const SETTINGS_READ = [
	"observeAfterTokens",
	"reflectAfterTokens",
	"observationsPoolMaxTokens",
	"observationsPoolTargetTokens",
	"agentMaxTokens",
	"passive",
	"model",
] as const;

type NumberKey = "observeAfterTokens" | "reflectAfterTokens" | "observationsPoolMaxTokens" | "observationsPoolTargetTokens" | "agentMaxTokens";

const NUMBER_ROWS: readonly { key: NumberKey; label: string; description: string }[] = [
	{ key: "observeAfterTokens", label: "Observe after tokens", description: "Source tokens since the last observation before the observer reads the conversation." },
	{ key: "reflectAfterTokens", label: "Reflect after tokens", description: "Source tokens since the last reflection before the reflector distills durable facts." },
	{ key: "observationsPoolMaxTokens", label: "Observation pool cap (tokens)", description: "When the active observations exceed this, the dropper runs; compaction keeps this much." },
	{ key: "observationsPoolTargetTokens", label: "Observation pool target (tokens)", description: "What the dropper aims for." },
	{ key: "agentMaxTokens", label: "Memory agent output tokens", description: "Output budget of each observer, reflector and dropper call." },
];

const NOTE =
	"Memory is built while the session runs: the observer records timestamped observations, the reflector distills durable facts, and compaction summarizes from them instead of re-summarizing the history.";

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<ObservationalSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-observational-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{NUMBER_ROWS.map((row) => (
					<li key={row.key}>
						<InputRow
							label={row.label}
							description={row.description}
							value={String(shown[row.key])}
							onChange={(text) => {
								const n = Number(text);
								if (Number.isInteger(n) && n > 0) setShown({ ...shown, [row.key]: n });
							}}
						/>
					</li>
				))}
				<li>
					<InputRow
						label="Memory model (provider/id)"
						description="Empty uses the session's model."
						value={shown.model}
						onChange={(text) => setShown({ ...shown, model: text })}
					/>
				</li>
				<CheckRow
					checked={shown.passive}
					label="Passive"
					description="No background memory agents; compaction still summarizes from what is recorded."
					onChange={(on) => setShown({ ...shown, passive: on })}
				/>
			</RowList>
		</div>
	);
}

/** The Settings part: the note, the number rows, the model and the passive switch, each saved on its own. */
export function SettingsSettings({ held, readOnly }: ThingSettingsProps<typeof ObservationalSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{NUMBER_ROWS.map((row) => (
					<NumberRow
						key={`${row.key}:${data[row.key]}`}
						label={row.label}
						description={row.description}
						value={data[row.key]}
						held={held}
						save={set === undefined ? undefined : (n, ctx) => set({ [row.key]: n }, ctx)}
					/>
				))}
				<ModelRow
					key={`model:${data.model}`}
					value={data.model}
					held={held}
					save={set === undefined ? undefined : (model, ctx) => set({ model }, ctx)}
				/>
				<PassiveRow
					key={`passive:${String(data.passive)}`}
					checked={data.passive}
					held={held}
					save={set === undefined ? undefined : (on, ctx) => set({ passive: on }, ctx)}
				/>
			</RowList>
		</Stack>
	);
}

function NumberRow({
	label,
	description,
	value,
	held,
	save,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: number;
	readonly held: Owned;
	readonly save: ((value: number, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	const [text, setText] = useState(String(value));
	const parsed = Number(text);
	const valid = Number.isInteger(parsed) && parsed > 0;
	return (
		<>
			<InputRow
				label={label}
				description={description}
				value={text}
				onChange={setText}
				onSubmit={
					save === undefined || !valid
						? undefined
						: () => {
								if (parsed !== value) void action.run((ctx) => save(parsed, ctx));
							}
				}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

function ModelRow({
	value,
	held,
	save,
}: {
	readonly value: string;
	readonly held: Owned;
	readonly save: ((value: string, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	const [text, setText] = useState(value);
	return (
		<>
			<InputRow
				label="Memory model (provider/id)"
				description="Empty uses the session's model."
				value={text}
				onChange={setText}
				onSubmit={
					save === undefined
						? undefined
						: () => {
								if (text !== value) void action.run((ctx) => save(text.trim(), ctx));
							}
				}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

function PassiveRow({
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
				label="Passive"
				description="No background memory agents after runs: nothing new is observed or reflected and no model calls are made; compaction still summarizes from what is already recorded."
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
