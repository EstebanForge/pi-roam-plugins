// The Quotas plugin on the page: its app (the Quotas page) and its settings thing's page.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, MonitoringIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { QuotasApp, QuotasSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { QuotasAppView } from "./quotas-app.tsx";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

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
	self.contribute(Translations, messages.translations);
});
