import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ApprovalForm } from "@estebanforge/pi-roam-approval-core/form";
import { AtlassianApproval, AtlassianToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { TOOLS_READ, ToolsMake, ToolsSettings } from "./tools-form.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, AtlassianApproval, ApprovalForm, { keepDraft: true });
	thingPage(self, AtlassianToolsKind, {
		title: messages.message("toolsTitle"),
		icon: DescriptionIcon,
		views: [],
		configuration: true,
		make: { component: ToolsMake },
		settings: { component: ToolsSettings, read: TOOLS_READ },
	});
	self.contribute(Translations, messages.translations);
});
