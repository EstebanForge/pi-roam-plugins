// The Quotas plugin on the page: its app (the Quotas page) and its settings thing's page.

import { Button } from "@earendil-works/elanor-react";
import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { appView, MonitoringIcon, thingPage, useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CodingRailSection, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { QuotasApp, QuotasSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { QuotasAppView } from "./quotas-app.tsx";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

/** The coding rail's Quotas button, below + New and Search: opens the Quotas app at the rail's place. */
function QuotasRailButton({ root }: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	return (
		<Button
			data-quotas-rail=""
			hierarchy="tertiary"
			iconStart={<MonitoringIcon />}
			onClick={() => links.open({ kind: "workspace", workspace: root }, { kind: "app", app: QuotasApp })}
		>
			{t("railLink")}
		</Button>
	);
}

const QUOTAS_RAIL_SECTION: CodingRailSection = {
	slot: "header",
	part: "estebanforge.quotas.rail",
	order: 3,
	component: QuotasRailButton,
};

export default defineFacet((_host, self) => {
	appView(self, {
		id: QuotasApp,
		title: messages.message("app"),
		icon: MonitoringIcon,
		component: QuotasAppView,
	});
	thingPage(self, QuotasSettingsKind, {
		title: messages.message("settingsTitle"),
		icon: MonitoringIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
	self.contribute(CodingRailSections, [QUOTAS_RAIL_SECTION]);
	self.contribute(Translations, messages.translations);
});
