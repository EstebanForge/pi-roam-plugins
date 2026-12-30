import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { serveApprovalWeb } from "@estebanforge/pi-roam-approval-core/plugin-web";
import { AtlassianApproval, AtlassianToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { TOOLS_READ, ToolsMake, ToolsSettings } from "./tools-form.tsx";
import { WRITE_TOOLS } from "./write-tools.ts";

export default defineFacet((_host, self) => {
	serveApprovalWeb(self, { request: AtlassianApproval, resultTools: WRITE_TOOLS });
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
