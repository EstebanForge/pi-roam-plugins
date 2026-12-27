// The Session auto name settings thing's page parts: its make form and its Settings part, both driven by one descriptor
// table over the settings' field names (contract.ts SETTINGS_KEYS): a new setting is one schema field and one entry
// here. Switches and picks save at once; the model, language and number fields are typed in place and saved on Enter.

import type { Context } from "@earendil-works/pi-roam/v1";
import { Stack } from "@earendil-works/elanor-react";
import {
	CheckRow,
	ErrorLine,
	InputRow,
	type MakeProps,
	type Owned,
	PickRow,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULTS, type SessionAutoNameSettings } from "./config.ts";
import { SessionAutoNameSettingsKind, SETTINGS_KEYS, type SomeSettings } from "./contract.ts";

/** What the Settings part reads: every setting. */
export const SETTINGS_READ = SETTINGS_KEYS;

const NOTE =
	"After the first answered run (or every N answered runs), a small model names the session from its first message and renames it. Only Pi Roam's mechanical first-message name, or a name this plugin set, is replaced: a name someone chose is never overwritten.";

const TRIGGER_OPTIONS = [
	{ value: "first-reply", label: "After the first reply" },
	{ value: "first-input", label: "From the user message alone (at the end of the first run)" },
] as const;

const STYLE_OPTIONS = [
	{ value: "natural", label: "Natural title" },
	{ value: "slug", label: "kebab-case slug" },
	{ value: "topic-project", label: "Topic ｜ project" },
] as const;

const THINKING_OPTIONS = [
	{ value: "off", label: "off" },
	{ value: "minimal", label: "minimal" },
	{ value: "low", label: "low" },
	{ value: "medium", label: "medium" },
	{ value: "high", label: "high" },
	{ value: "xhigh", label: "xhigh" },
	{ value: "max", label: "max" },
] as const;

type PickOptions = readonly { readonly value: string; readonly label: string }[];
type Field =
	| { readonly key: keyof SessionAutoNameSettings; readonly kind: "switch"; readonly label: string; readonly description: string }
	| { readonly key: keyof SessionAutoNameSettings; readonly kind: "pick"; readonly label: string; readonly description: string; readonly options: PickOptions }
	| { readonly key: keyof SessionAutoNameSettings; readonly kind: "text"; readonly label: string; readonly description: string }
	| { readonly key: keyof SessionAutoNameSettings; readonly kind: "number"; readonly label: string; readonly description: string; readonly min: number; readonly max: number };

/** Every setting's row: label, description, control and, for picks and numbers, its choices and bounds. */
const FIELDS: readonly Field[] = [
	{ key: "enabled", kind: "switch", label: "Enabled", description: "Name the session with a small model call." },
	{ key: "trigger", kind: "pick", label: "Trigger", description: "When the first naming runs.", options: TRIGGER_OPTIONS },
	{ key: "style", kind: "pick", label: "Style", description: "The shape of the generated name.", options: STYLE_OPTIONS },
	{ key: "thinking", kind: "pick", label: "Thinking", description: "Reasoning effort for the naming call (off sends none).", options: THINKING_OPTIONS },
	{ key: "model", kind: "text", label: "Naming model (provider/id)", description: "Empty uses the session's model." },
	{ key: "language", kind: "text", label: "Language", description: "BCP-47 tag of the name's language, e.g. en, es, pt-BR." },
	{ key: "reRenameEveryNTurns", kind: "number", label: "Re-rename every N answered runs", description: "0 never renames again; only a name this plugin set is replaced.", min: 0, max: 100 },
	{ key: "maxLength", kind: "number", label: "Max name length", description: "Most characters in the generated name (1-200).", min: 1, max: 200 },
];

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<SessionAutoNameSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	const change = (key: keyof SessionAutoNameSettings, value: unknown) => setShown({ ...shown, [key]: value });
	return (
		<div data-session-auto-name-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{FIELDS.map((field) => {
					switch (field.kind) {
						case "switch":
							return (
								<CheckRow
									key={field.key}
									checked={shown[field.key] as boolean}
									label={field.label}
									description={field.description}
									onChange={(on) => change(field.key, on)}
								/>
							);
						case "pick":
							return (
								<PickRow
									key={field.key}
									label={field.label}
									description={field.description}
									options={[...field.options]}
									value={shown[field.key] as string}
									onPick={(value) => change(field.key, value)}
								/>
							);
						case "text":
							return (
								<li key={field.key}>
									<InputRow
										label={field.label}
										description={field.description}
										value={shown[field.key] as string}
										onChange={(text) => change(field.key, text)}
									/>
								</li>
							);
						case "number":
							return (
								<li key={field.key}>
									<MakeNumberRow
										label={field.label}
										description={field.description}
										value={shown[field.key] as number}
										min={field.min}
										max={field.max}
										onChange={(n) => change(field.key, n)}
									/>
								</li>
							);
					}
				})}
			</RowList>
		</div>
	);
}

/** The Settings part: every setting saved on its own. */
export function SettingsSettings({ held, readOnly }: ThingSettingsProps<typeof SessionAutoNameSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	const saveValue =
		(key: keyof SessionAutoNameSettings) =>
		async (value: unknown, ctx: Context): Promise<unknown> => {
			if (set === undefined) return;
			await set({ [key]: value } as SomeSettings, ctx);
		};
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{FIELDS.map((field) => {
					const value = data[field.key];
					switch (field.kind) {
						case "switch":
							return (
								<EnabledRow
									key={`${field.key}:${String(value)}`}
									checked={value as boolean}
									label={field.label}
									description={field.description}
									held={held}
									save={set === undefined ? undefined : saveValue(field.key)}
								/>
							);
						case "pick":
							return (
								<PickKeyRow
									key={`${field.key}:${String(value)}`}
									label={field.label}
									description={field.description}
									options={field.options}
									value={value as string}
									held={held}
									save={set === undefined ? undefined : saveValue(field.key)}
								/>
							);
						case "text":
							return (
								<TextKeyRow
									key={`${field.key}:${String(value)}`}
									label={field.label}
									description={field.description}
									value={value as string}
									held={held}
									save={set === undefined ? undefined : saveValue(field.key)}
								/>
							);
						case "number":
							return (
								<NumberKeyRow
									key={`${field.key}:${String(value)}`}
									label={field.label}
									description={field.description}
									value={value as number}
									min={field.min}
									max={field.max}
									held={held}
									save={set === undefined ? undefined : saveValue(field.key)}
								/>
							);
					}
				})}
			</RowList>
		</Stack>
	);
}

function EnabledRow({
	checked,
	label,
	description,
	held,
	save,
}: {
	readonly checked: boolean;
	readonly label: string;
	readonly description: string;
	readonly held: Owned;
	readonly save: ((on: boolean, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	return (
		<>
			<SwitchRow checked={checked} label={label} description={description} disabled={action.pending} onChange={save === undefined ? undefined : (on) => action.run((ctx) => save(on, ctx))} />
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

function PickKeyRow({
	label,
	description,
	options,
	value,
	held,
	save,
}: {
	readonly label: string;
	readonly description: string;
	readonly options: PickOptions;
	readonly value: string;
	readonly held: Owned;
	readonly save: ((value: string, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	return (
		<>
			<PickRow
				label={label}
				description={description}
				options={[...options]}
				value={value}
				onPick={
					save === undefined
						? undefined
						: (next) => {
								if (!action.pending) void action.run((ctx) => save(next, ctx));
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

function TextKeyRow({
	label,
	description,
	value,
	held,
	save,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: string;
	readonly held: Owned;
	readonly save: ((value: string, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	const [text, setText] = useState(value);
	return (
		<>
			<InputRow
				label={label}
				description={description}
				value={text}
				onChange={setText}
				onSubmit={
					save === undefined
						? undefined
						: () => {
								const next = text.trim();
								if (next !== value) void action.run((ctx) => save(next, ctx));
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

function NumberKeyRow({
	label,
	description,
	value,
	min,
	max,
	held,
	save,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: number;
	readonly min: number;
	readonly max: number;
	readonly held: Owned;
	readonly save: ((value: number, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	const [text, setText] = useState(String(value));
	const parsed = Number(text);
	const valid = Number.isInteger(parsed) && parsed >= min && parsed <= max;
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

/** A number field of the make form: the typed text stays local so an invalid or empty field can be cleared and retyped. */
function MakeNumberRow({
	label,
	description,
	value,
	min,
	max,
	onChange,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: number;
	readonly min: number;
	readonly max: number;
	readonly onChange: (value: number) => void;
}) {
	const [text, setText] = useState(String(value));
	return (
		<InputRow
			label={label}
			description={description}
			value={text}
			onChange={(next) => {
				setText(next);
				const n = Number(next);
				if (next.trim() !== "" && Number.isInteger(n) && n >= min && n <= max) onChange(n);
			}}
		/>
	);
}
