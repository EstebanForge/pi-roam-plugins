// The Voice input settings thing's page parts: its make form and its Settings part, both driven by one descriptor table
// over the settings' field names (contract.ts SETTINGS_KEYS): a new setting is one schema field and one entry here.
// Switches save at once; the text fields are typed in place and saved on Enter (the prompt on blur, as a text area).

import { Field, Stack, TextArea } from "@earendil-works/elanor-react";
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
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DEFAULTS, type VoiceInputSettings } from "./config.ts";
import { SETTINGS_KEYS, type SomeSettings, type VoiceInputSettingsKind } from "./contract.ts";

/** What the Settings part reads: every setting. */
export const SETTINGS_READ = SETTINGS_KEYS;

const NOTE =
	"The mic button beside Send records a clip and transcribes it through the local Parakeet sidecar. Empty sidecar address uses the browser's own speech recognizer instead. Polish sends the transcript text (never the audio) to the model named here; its API key is read from the environment variable named, never stored.";

type SettingField =
	| {
			readonly key: keyof VoiceInputSettings;
			readonly kind: "switch";
			readonly label: string;
			readonly description: string;
	  }
	| {
			readonly key: keyof VoiceInputSettings;
			readonly kind: "text";
			readonly label: string;
			readonly description: string;
	  }
	| {
			readonly key: keyof VoiceInputSettings;
			readonly kind: "prompt";
			readonly label: string;
			readonly description: string;
	  };

/** Every setting's row: label, description and control. */
const FIELDS: readonly SettingField[] = [
	{
		key: "sidecar",
		kind: "text",
		label: "Sidecar address",
		description:
			"The Parakeet sidecar's host:port (e.g. 127.0.0.1:8100). Empty uses the browser's speech recognizer.",
	},
	{
		key: "polish",
		kind: "switch",
		label: "Polish transcripts",
		description: "Clean up the transcript with a model after the sidecar transcribes it.",
	},
	{ key: "polishModel", kind: "text", label: "Polish model", description: "The Gemini model name." },
	{
		key: "keyEnv",
		kind: "text",
		label: "API key environment variable",
		description: "Name of the environment variable holding the model's API key (default GEMINI_API_KEY).",
	},
	{
		key: "prompt",
		kind: "prompt",
		label: "Polish prompt",
		description: "The proofreader instructions sent as the system prompt.",
	},
];

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<VoiceInputSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(props.onState, () => ({ kind: "ready", input: shown }), [shown]);
	const change = (key: keyof VoiceInputSettings, value: unknown) => setShown({ ...shown, [key]: value });
	return (
		<div data-voice-input-make="">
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
						case "prompt":
							return (
								<li key={field.key}>
									<PromptField
										label={field.label}
										description={field.description}
										value={shown[field.key] as string}
										onChange={(text) => change(field.key, text)}
									/>
								</li>
							);
						default:
							return null;
					}
				})}
			</RowList>
		</div>
	);
}

/** The Settings part: every setting saved on its own. */
export function SettingsSettings({
	held,
	readOnly,
}: ThingSettingsProps<typeof VoiceInputSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	const save = (key: keyof VoiceInputSettings, value: unknown, ctx: Context) =>
		set?.({ [key]: value } as SomeSettings, ctx);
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
									save={set === undefined ? undefined : (on, ctx) => save(field.key, on, ctx)}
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
									save={set === undefined ? undefined : (next, ctx) => save(field.key, next, ctx)}
								/>
							);
						case "prompt":
							return (
								<PromptKeyRow
									key={`${field.key}:${String(value)}`}
									label={field.label}
									description={field.description}
									value={value as string}
									held={held}
									save={set === undefined ? undefined : (next, ctx) => save(field.key, next, ctx)}
								/>
							);
						default:
							return null;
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
			<SwitchRow
				checked={checked}
				label={label}
				description={description}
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

function PromptKeyRow({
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
	const commit = () => {
		if (save === undefined || text === value) return;
		void action.run((ctx) => save(text, ctx));
	};
	return (
		<>
			<PromptField
				label={label}
				description={description}
				value={text}
				onChange={setText}
				onBlur={save === undefined ? undefined : commit}
			/>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}

/** A multi-line text field: the prompt, in the make form and on the Settings part. */
function PromptField({
	label,
	description,
	value,
	onChange,
	onBlur,
}: {
	readonly label: string;
	readonly description: string;
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly onBlur?: (() => void) | undefined;
}) {
	return (
		<Field.Root>
			<Field.Label>{label}</Field.Label>
			<TextArea rows={8} value={value} onValueChange={onChange} onBlur={onBlur} />
			<Field.Description>{description}</Field.Description>
		</Field.Root>
	);
}
