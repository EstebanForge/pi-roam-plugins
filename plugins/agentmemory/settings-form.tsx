// The Agent memory settings thing's page parts: its make form and its Settings part. Switches save at once; the
// recall limit is typed in place and saved on Enter.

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
import { DEFAULTS, type AgentMemorySettings } from "./config.ts";
import { AgentMemorySettingsKind, type SomeSettings } from "./contract.ts";

/** What the Settings part reads. */
export const SETTINGS_READ = ["autostart", "npxFallback", "autoRecall", "recallLimit", "observe"] as const;

const NOTE =
	"Cross-session memory through the agentmemory server (AGENTMEMORY_URL, AGENTMEMORY_SECRET). Recall searches the newest user message before each request and injects the hits; observe posts each answered run back as an observation.";

const SWITCHES: readonly { key: "autostart" | "npxFallback" | "autoRecall" | "observe"; label: string; description: string }[] = [
	{
		key: "autostart",
		label: "Auto-start server",
		description: "Start a local agentmemory server when it is down and the address is loopback (off by default).",
	},
	{
		key: "npxFallback",
		label: "npx fallback",
		description: "When the agentmemory CLI is not on PATH, start it with npx -y @agentmemory/agentmemory@latest.",
	},
	{
		key: "autoRecall",
		label: "Automatic recall",
		description: "Search agentmemory for the newest user message before each request and inject the hits as a user message.",
	},
	{
		key: "observe",
		label: "Observe runs",
		description: "Post each answered run (user prompt and final answer) back to agentmemory as an observation.",
	},
];

/** The make form: the settings starting from `prefill` (the overridden thing's) or the defaults. */
export function SettingsMake(props: MakeProps<SomeSettings>) {
	const [shown, setShown] = useState<AgentMemorySettings>({ ...DEFAULTS, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-agentmemory-make="">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{SWITCHES.map((row) => (
					<CheckRow
						key={row.key}
						checked={shown[row.key]}
						label={row.label}
						description={row.description}
						onChange={(on) => setShown({ ...shown, [row.key]: on })}
					/>
				))}
				<li>
					<InputRow
						label="Recall limit"
						description="How many memories automatic recall injects (1-10)."
						value={String(shown.recallLimit)}
						onChange={(text) => {
							const n = Number(text);
							if (Number.isInteger(n) && n >= 1 && n <= 10) setShown({ ...shown, recallLimit: n });
						}}
					/>
				</li>
			</RowList>
		</div>
	);
}

/** The Settings part: the note, the switches and the recall limit, each saved on its own. */
export function SettingsSettings({ held, readOnly }: ThingSettingsProps<typeof AgentMemorySettingsKind, typeof SETTINGS_READ>) {
	const data = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{NOTE}</RowNote>
			<RowList>
				{SWITCHES.map((row) => (
					<SwitchRow_
						key={`${row.key}:${String(data[row.key])}`}
						label={row.label}
						description={row.description}
						checked={data[row.key]}
						held={held}
						save={set === undefined ? undefined : (on, ctx) => set({ [row.key]: on }, ctx)}
					/>
				))}
				<LimitRow
					key={`recallLimit:${data.recallLimit}`}
					value={data.recallLimit}
					held={held}
					save={set === undefined ? undefined : (n, ctx) => set({ recallLimit: n }, ctx)}
				/>
			</RowList>
		</Stack>
	);
}

function SwitchRow_({
	label,
	description,
	checked,
	held,
	save,
}: {
	readonly label: string;
	readonly description: string;
	readonly checked: boolean;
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

function LimitRow({
	value,
	held,
	save,
}: {
	readonly value: number;
	readonly held: Owned;
	readonly save: ((value: number, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	const [text, setText] = useState(String(value));
	const parsed = Number(text);
	const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 10;
	return (
		<>
			<InputRow
				label="Recall limit"
				description="How many memories automatic recall injects (1-10)."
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
