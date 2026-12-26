// The Session auto name settings thing's page parts: its make form and its Settings part. Switches and picks save at
// once; the model, language and number fields are typed in place and saved on Enter.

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
import { SessionAutoNameSettingsKind, type SomeSettings } from "./contract.ts";

/** What the Settings part reads. */
export const SETTINGS_READ = ["enabled", "trigger", "model", "thinking", "style", "language", "reRenameEveryNTurns", "maxLength"] as const;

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

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<SessionAutoNameSettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-session-auto-name-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<CheckRow checked={shown.enabled} label="Enabled" description="Name the session with a small model call." onChange={(on) => setShown({ ...shown, enabled: on })} />
				<PickRow label="Trigger" description="When the first naming runs." options={[...TRIGGER_OPTIONS]} value={shown.trigger} onPick={(value) => setShown({ ...shown, trigger: value as SessionAutoNameSettings["trigger"] })} />
				<PickRow label="Style" description="The shape of the generated name." options={[...STYLE_OPTIONS]} value={shown.style} onPick={(value) => setShown({ ...shown, style: value as SessionAutoNameSettings["style"] })} />
				<PickRow label="Thinking" description="Reasoning effort for the naming call (off sends none)." options={[...THINKING_OPTIONS]} value={shown.thinking} onPick={(value) => setShown({ ...shown, thinking: value as SessionAutoNameSettings["thinking"] })} />
				<li>
					<InputRow label="Naming model (provider/id)" description="Empty uses the session's model." value={shown.model} onChange={(text) => setShown({ ...shown, model: text })} />
				</li>
				<li>
					<InputRow label="Language" description="BCP-47 tag of the name's language, e.g. en, es, pt-BR." value={shown.language} onChange={(text) => setShown({ ...shown, language: text })} />
				</li>
				<li>
					<MakeNumberRow
						label="Re-rename every N answered runs"
						description="0 never renames again; only a name this plugin set is replaced."
						value={shown.reRenameEveryNTurns}
						min={0}
						max={100}
						onChange={(n) => setShown({ ...shown, reRenameEveryNTurns: n })}
					/>
				</li>
				<li>
					<MakeNumberRow
						label="Max name length"
						description="Most characters in the generated name (1-200)."
						value={shown.maxLength}
						min={1}
						max={200}
						onChange={(n) => setShown({ ...shown, maxLength: n })}
					/>
				</li>
			</RowList>
		</div>
	);
}

/** The Settings part: every setting saved on its own. */
export function SettingsSettings({ held, readOnly }: ThingSettingsProps<typeof SessionAutoNameSettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				<EnabledRow key={`enabled:${String(data.enabled)}`} checked={data.enabled} held={held} save={set === undefined ? undefined : (on, ctx) => set({ enabled: on }, ctx)} />
				<PickKeyRow key={`trigger:${data.trigger}`} label="Trigger" description="When the first naming runs." options={TRIGGER_OPTIONS} value={data.trigger} held={held} save={set === undefined ? undefined : (value, ctx) => set({ trigger: value as SessionAutoNameSettings["trigger"] }, ctx)} />
				<PickKeyRow key={`style:${data.style}`} label="Style" description="The shape of the generated name." options={STYLE_OPTIONS} value={data.style} held={held} save={set === undefined ? undefined : (value, ctx) => set({ style: value as SessionAutoNameSettings["style"] }, ctx)} />
				<PickKeyRow key={`thinking:${data.thinking}`} label="Thinking" description="Reasoning effort for the naming call (off sends none)." options={THINKING_OPTIONS} value={data.thinking} held={held} save={set === undefined ? undefined : (value, ctx) => set({ thinking: value as SessionAutoNameSettings["thinking"] }, ctx)} />
				<TextKeyRow key={`model:${data.model}`} label="Naming model (provider/id)" description="Empty uses the session's model." value={data.model} held={held} save={set === undefined ? undefined : (value, ctx) => set({ model: value }, ctx)} />
				<TextKeyRow key={`language:${data.language}`} label="Language" description="BCP-47 tag of the name's language, e.g. en, es, pt-BR." value={data.language} held={held} save={set === undefined ? undefined : (value, ctx) => set({ language: value }, ctx)} />
				<NumberKeyRow key={`reRename:${data.reRenameEveryNTurns}`} label="Re-rename every N answered runs" description="0 never renames again; only a name this plugin set is replaced." value={data.reRenameEveryNTurns} min={0} max={100} held={held} save={set === undefined ? undefined : (n, ctx) => set({ reRenameEveryNTurns: n }, ctx)} />
				<NumberKeyRow key={`maxLength:${data.maxLength}`} label="Max name length" description="Most characters in the generated name (1-200)." value={data.maxLength} min={1} max={200} held={held} save={set === undefined ? undefined : (n, ctx) => set({ maxLength: n }, ctx)} />
			</RowList>
		</Stack>
	);
}

function EnabledRow({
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
			<SwitchRow checked={checked} label="Enabled" description="Name the session with a small model call." disabled={action.pending} onChange={save === undefined ? undefined : (on) => action.run((ctx) => save(on, ctx))} />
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
	readonly options: readonly { readonly value: string; readonly label: string }[];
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
				pending={action.pending}
				onPick={save === undefined ? undefined : (next) => action.run((ctx) => save(next, ctx))}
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
