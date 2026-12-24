// The Atlassian tools kind's page parts: its make form (ToolsMake) and its Settings part (ToolsSettings), one switch
// per tool group (Jira, Jira Software, Confluence).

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
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type AtlassianSwitches, AtlassianToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

/** The switches in the order Settings shows them. */
export const TOOL_SWITCHES = ["jira", "jiraSoftware", "confluence"] as const;

/** Every switch on: what a new thing starts with when it overrides none. */
const ALL_ON: AtlassianSwitches = { jira: true, jiraSoftware: true, confluence: true };

/** What the Settings part reads. */
export const TOOLS_READ = ["jira", "jiraSoftware", "confluence"] as const;

/** The make form: the note and the switches, starting from `prefill` (the overridden thing's) or all on. */
export function ToolsMake(props: MakeProps<AtlassianSwitches>) {
	const { t } = useMessages(messages);
	const [shown, setShown] = useState<AtlassianSwitches>({ ...ALL_ON, ...props.prefill });
	useMakeState(
		props.onState,
		() => ({ kind: "ready", input: shown }),
		[shown],
	);
	return (
		<div data-atlassian-tools-make="">
			<RowNote>{t("toolsNote")}</RowNote>
			<RowList>
				{TOOL_SWITCHES.map((name) => (
					<CheckRow
						key={name}
						checked={shown[name]}
						data={{ "data-atlassian-switch": name }}
						label={t(name)}
						disabled={props.blocked}
						onChange={(on) => setShown({ ...shown, [name]: on })}
					/>
				))}
			</RowList>
		</div>
	);
}

/** The Settings part: the note and the three switches, each saved on its own where the part isn't read-only. */
export function ToolsSettings({ held, readOnly }: ThingSettingsProps<typeof AtlassianToolsKind, typeof TOOLS_READ>) {
	const { t } = useMessages(messages);
	const values = held.data;
	const set = readOnly ? undefined : held.can.edit?.set;
	return (
		<Stack gap="xxSmall">
			<RowNote>{t("toolsNote")}</RowNote>
			<RowList>
				{TOOL_SWITCHES.map((name) => (
					<ToolSwitch
						key={name}
						name={name}
						label={t(name)}
						line={t(LINES[name])}
						checked={values[name]}
						held={held}
						save={set === undefined ? undefined : (on, ctx) => set({ [name]: on }, ctx)}
					/>
				))}
			</RowList>
		</Stack>
	);
}

/** The description line of each switch. */
const LINES = {
	jira: "jiraLine",
	jiraSoftware: "jiraSoftwareLine",
	confluence: "confluenceLine",
} as const;

/** One switch, saving through `save` with its own pending and refusal state. */
function ToolSwitch({
	name,
	label,
	line,
	checked,
	held,
	save,
}: {
	readonly name: string;
	readonly label: string;
	readonly line: string;
	readonly checked: boolean;
	readonly held: Owned;
	readonly save: ((on: boolean, context: Context) => Promise<unknown>) | undefined;
}) {
	const action = useAction(held);
	return (
		<>
			<SwitchRow
				checked={checked}
				data={{ "data-atlassian-switch": name }}
				label={label}
				disabled={action.pending}
				onChange={save === undefined ? undefined : (on) => action.run((ctx) => save(on, ctx))}
			/>
			<li data-atlassian-line="">{line}</li>
			{action.error === undefined ? null : (
				<li>
					<ErrorLine text={action.error} />
				</li>
			)}
		</>
	);
}
