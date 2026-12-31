import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { MemoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ObservationalSettingsKind } from "./contract.ts";
import { MemoryPane } from "./contract.web.ts";
import { MemoryPaneView } from "./memory-pane.tsx";
import { memoryRoute } from "./memory-route.ts";
import { messages } from "./messages.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: MemoryPane,
			title: messages.message("paneTitle"),
			icon: MemoryIcon,
			component: MemoryPaneView,
			route: memoryRoute,
		}),
	]);
	thingPage(self, ObservationalSettingsKind, {
		title: messages.message("title"),
		icon: MemoryIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
	self.contribute(Translations, messages.translations);
});
