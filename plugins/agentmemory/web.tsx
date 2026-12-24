import { defineFacet } from "@earendil-works/pi-roam/v1";
import { MemoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { AgentMemorySettingsKind, MemoryDeleteApproval } from "./contract.ts";
import { DeleteForm } from "./delete-form.tsx";
import { messages } from "./messages.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, MemoryDeleteApproval, DeleteForm, { keepDraft: true });
	thingPage(self, AgentMemorySettingsKind, {
		title: messages.message("title"),
		icon: MemoryIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
});
