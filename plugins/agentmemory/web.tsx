import { defineFacet } from "@earendil-works/pi-roam/v1";
import { MemoryIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ApprovalResultCard } from "@estebanforge/pi-roam-approval-core/result";
import { AgentMemorySettingsKind, MemoryDeleteApproval } from "./contract.ts";
import { DeleteForm } from "./delete-form.tsx";
import { messages } from "./messages.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, MemoryDeleteApproval, DeleteForm, { keepDraft: true });
	// An approved delete shows its success line in the transcript (and nothing when the engine removed nothing).
	toolCard(self, "memory_delete", { result: ApprovalResultCard });
	thingPage(self, AgentMemorySettingsKind, {
		title: messages.message("title"),
		icon: MemoryIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
});
