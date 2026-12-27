// The Voice input settings thing's page parts: its make form and its Settings part, both driven by one descriptor table
// over the settings' field names (contract.ts): a new setting is one schema field and one entry here. Switches save at
// once; the text fields are typed in place and saved on Enter (the prompt on blur). The Gemini key is not a setting:
// it is written to Pi's Secrets through the kind's `setKey` method and never shown again.

import { Button, Field, Stack, TextArea } from "@earendil-works/elanor-react";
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
import { SETTINGS_READ, type SomeSettings, type VoiceInputSettingsKind } from "./contract.ts";

export { SETTINGS_READ };

const NOTE =
	"Voice mode keeps the microphone open while you speak: a pause ends an utterance, which is transcribed and inserted at the caret. By default the plugin runs the dictate sidecar itself (Parakeet v3 on this machine); set an address instead to use one already running, or leave the address empty to use the browser's own speech recognizer. Polish sends the transcript text (never the audio) to the model named here; the API key is kept in Pi's Secrets, with the environment variable named here as fallback.";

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

const FIELDS: readonly SettingField[] = [
	{
		key: "own",
		kind: "switch",
		label: "Run the speech server here",
		description: "The plugin starts the dictate sidecar itself, on a free loopback port.",
	},
	{
		key: "binary",
		kind: "text",
		label: "Sidecar binary",
		description:
			"Path to the dictate-sidecar executable (empty: found on PATH, else ~/Apps/sherpa-onnx/dictate-sidecar/).",
	},
	{
		key: "modelDir",
		kind: "text",
		label: "Model folder",
		description:
			"The Parakeet model folder (empty: ~/.local/share/sherpa-onnx/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8).",
	},
	{
		key: "sidecar",
		kind: "text",
		label: "Sidecar address",
		description:
			"When not running it here: the speech server's host:port. Empty uses the browser's speech recognizer.",
	},
	{ key: "polishModel", kind: "text", label: "Polish model", description: "The Gemini model name." },
	{
		key: "keyEnv",
		kind: "text",
		label: "API key environment variable",
		description: "Read when no key is saved in Pi's Secrets (default GEMINI_API_KEY).",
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

/** The Settings part: every setting saved on its own, and the Gemini key in Pi's Secrets. */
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
			<KeyRow held={held} keySet={data.keySet} readOnly={readOnly} />
		</Stack>
	);
}

/** The Gemini key: typed in to save into Pi's Secrets (never shown again), removable. */
function KeyRow({
	held,
	keySet,
	readOnly,
}: {
	readonly held: Owned;
	readonly keySet: boolean;
	readonly readOnly: boolean;
}) {
	const action = useAction(held);
	const [text, setText] = useState("");
	const edit = readOnly ? undefined : held.can.edit;
	const submit =
		edit?.setKey === undefined
			? undefined
			: () => {
					const key = text.trim();
					if (key === "") return;
					void action
						.run((ctx) => edit.setKey({ key }, ctx))
						.then((result) => {
							if (result.kind === "done") setText("");
						});
				};
	return (
		<>
			<InputRow
				label="Gemini API key"
				description={
					keySet
						? "A key is saved in Pi's Secrets. Type a new one to replace it."
						: "Saved in Pi's Secrets (never shown again). When none is saved, the environment variable above is read."
				}
				value={text}
				onChange={setText}
				onSubmit={submit}
			/>
			{keySet && edit?.clearKey !== undefined ? (
				<li>
					<Button
						hierarchy="tertiary"
						density="compact"
						pending={action.pending}
						onClick={() => {
							void action.run((ctx) => edit.clearKey({}, ctx));
						}}
					>
						Remove saved key
					</Button>
				</li>
			) : null}
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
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
