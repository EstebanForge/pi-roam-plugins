import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ApprovalForm } from "@estebanforge/pi-roam-approval-core/form";
import { ApprovalResultCard } from "@estebanforge/pi-roam-approval-core/result";
import { AtlassianApproval, AtlassianToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { TOOLS_READ, ToolsMake, ToolsSettings } from "./tools-form.tsx";
import { WRITE_TOOLS } from "./write-tools.ts";

export default defineFacet((_host, self) => {
	requestForm(self, AtlassianApproval, ApprovalForm, { keepDraft: true });
	// Approved Jira and Confluence writes show their success line and, where the result has a page, its browser URL.
	for (const tool of WRITE_TOOLS) toolCard(self, tool, { result: ApprovalResultCard });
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
