import { defineFacet } from "@earendil-works/pi-roam/v1";
import { MemoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ObservationalSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ObservationalSettingsKind, {
		title: messages.message("title"),
		icon: MemoryIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
});
