import { Text } from "@earendil-works/elanor-react";
import { defineFacet, NO_TIME, Translations } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	RowHeading,
	RowList,
	TextRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
	useWatch,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelsRefreshedRow, ModelsRow } from "@earendil-works/pi-roam/v1/web/providers";
import { ClaudeMark } from "./claude-mark.tsx";
import { ClaudeModels } from "./contract.ts";
import { messages } from "./messages.ts";

const READ = ["info", "models", "modelsRefreshedAt", "about", "cli"] as const;

export default defineFacet((_host, self) => {
	thingPage(self, ClaudeModels, {
		title: messages.message("kindTitle"),
		icon: ClaudeMark,
		views: [],
		configuration: true,
		status: { component: Status, read: ["cli"] },
		settings: { component: Settings, read: READ },
	});
	self.contribute(Translations, messages.translations);
});

function Status({ held }: ThingSettingsProps<typeof ClaudeModels, readonly ["cli"]>) {
	const { t } = useMessages(messages);
	const { state, detail } = held.data.cli;
	const said = state === "unknown" ? t("unknown", detail) : t(state);
	return <Text data-claude-status={state}>{said}</Text>;
}

function Settings({ held, readOnly }: ThingSettingsProps<typeof ClaudeModels, typeof READ>) {
	const { t } = useMessages(messages);
	const { info, models, modelsRefreshedAt, about } = held.data;
	const refresh = readOnly ? undefined : held.can.manage?.refreshModels;
	const action = useAction(held.can.manage);
	const path = useWatch(held.can.inspect?.command) ?? "";
	return (
		<>
			<RowHeading>{t("details")}</RowHeading>
			<RowList>
				<ModelsRow models={models.rows} providerName={info.providerName} />
				<ModelsRefreshedRow
					refreshedAt={modelsRefreshedAt}
					refresh={refresh && { run: () => void action.run((ctx) => refresh({}, ctx)), pending: action.pending }}
				/>
				{about.checkedAt === NO_TIME ? null : (
					<ValueRow label={t("checked")} value={t("checkedAt", about.checkedAt)} />
				)}
				{about.version === "" ? null : <ValueRow label={t("version")} value={about.version} />}
				{path === "" ? null : <TextRow data={{ "data-claude-path": "" }} empty="" text={path} whole />}
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
