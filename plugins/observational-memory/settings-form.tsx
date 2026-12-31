// The Observational memory settings thing's page parts: its make form and its Settings part. Numbers are typed in
// place and saved on Enter; the passive switch saves at once; the model is `provider/id` (empty: the session's model).

import { Stack } from "@earendil-works/elanor-react";
import type { Context } from "@earendil-works/pi-roam/v1";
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
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULTS, type ObservationalSettings } from "./config.ts";
import { ObservationalSettingsKind, type SomeSettings } from "./contract.ts";
import { messages } from "./messages.ts";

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

type NumberKey =
	| "observeAfterTokens"
	| "reflectAfterTokens"
	| "observationsPoolMaxTokens"
	| "observationsPoolTargetTokens"
	| "agentMaxTokens";

const NUMBER_ROWS: readonly {
	key: NumberKey;
	label:
		| "settingsObserveLabel"
		| "settingsReflectLabel"
		| "settingsPoolMaxLabel"
		| "settingsPoolTargetLabel"
		| "settingsAgentMaxLabel";
	description:
		| "settingsObserveDesc"
		| "settingsReflectDesc"
		| "settingsPoolMaxDesc"
		| "settingsPoolTargetDesc"
		| "settingsAgentMaxDesc";
}[] = [
	{ key: "observeAfterTokens", label: "settingsObserveLabel", description: "settingsObserveDesc" },
	{ key: "reflectAfterTokens", label: "settingsReflectLabel", description: "settingsReflectDesc" },
	{ key: "observationsPoolMaxTokens", label: "settingsPoolMaxLabel", description: "settingsPoolMaxDesc" },
	{ key: "observationsPoolTargetTokens", label: "settingsPoolTargetLabel", description: "settingsPoolTargetDesc" },
	{ key: "agentMaxTokens", label: "settingsAgentMaxLabel", description: "settingsAgentMaxDesc" },
];

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState<ObservationalSettings>({ ...DEFAULTS, ...props.prefill });
	const targetExceedsCap = shown.observationsPoolTargetTokens > shown.observationsPoolMaxTokens;
	useMakeState(
		props.onState,
		() =>
			targetExceedsCap
				? { kind: "missing", line: t("settingsTargetExceedsCap") }
				: { kind: "ready", input: shown },
		[shown, targetExceedsCap, t],
	);
	return (
		<div data-observational-make="">
			<RowNote>{t("settingsNote")}</RowNote>
			<RowList>
				{NUMBER_ROWS.map((row) => (
					<li key={row.key}>
						<InputRow
							description={t(row.description)}
							label={t(row.label)}
							onChange={(text) => {
								const n = Number(text);
								if (Number.isInteger(n) && n > 0) setShown({ ...shown, [row.key]: n });
							}}
							value={String(shown[row.key])}
						/>
					</li>
				))}
				{targetExceedsCap ? (
					<li>
						<ErrorLine text={t("settingsTargetExceedsCap")} />
					</li>
				) : null}
				<li>
					<InputRow
						description={t("settingsModelDesc")}
						label={t("settingsModelLabel")}
						onChange={(text) => setShown({ ...shown, model: text })}
						value={shown.model}
					/>
				</li>
				<CheckRow
					checked={shown.passive}
					description={t("settingsPassiveShortDesc")}
					label={t("settingsPassiveLabel")}
					onChange={(on) => setShown({ ...shown, passive: on })}
				/>
			</RowList>
		</div>
	);
}

/** The Settings part: the note, the number rows, the model and the passive switch, each saved on its own. */
export function SettingsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof ObservationalSettingsKind, typeof SETTINGS_READ>) {
	const { t } = useMessages(messages);
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{t("settingsNote")}</RowNote>
			<RowList>
				{NUMBER_ROWS.map((row) => (
					<NumberRow
						description={t(row.description)}
						held={held}
						key={`${row.key}:${data[row.key]}`}
						label={t(row.label)}
						save={set === undefined ? undefined : (n, ctx) => set({ [row.key]: n }, ctx)}
						value={data[row.key]}
					/>
				))}
				<ModelRow
					held={held}
					key={`model:${data.model}`}
					save={set === undefined ? undefined : (model, ctx) => set({ model }, ctx)}
					value={data.model}
				/>
				<PassiveRow
					checked={data.passive}
					held={held}
					key={`passive:${String(data.passive)}`}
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
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [text, setText] = useState(value);
	return (
		<>
			<InputRow
				description={t("settingsModelDesc")}
				label={t("settingsModelLabel")}
				onChange={setText}
				onSubmit={
					save === undefined
						? undefined
						: () => {
								if (text !== value) void action.run((ctx) => save(text.trim(), ctx));
							}
				}
				value={text}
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
	const { t } = useMessages(messages);
	const action = useAction(held);
	return (
		<>
			<SwitchRow
				checked={checked}
				description={t("settingsPassiveLongDesc")}
				disabled={action.pending}
				label={t("settingsPassiveLabel")}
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
