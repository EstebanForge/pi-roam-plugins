import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingPage, LayersIcon } from "@earendil-works/pi-roam/v1/web";
import { CodeGraphSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, CodeGraphSettingsKind, {
		title: messages.message("title"),
		icon: LayersIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
});
