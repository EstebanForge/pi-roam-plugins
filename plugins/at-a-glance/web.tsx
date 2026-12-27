import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, InboxIcon } from "@earendil-works/pi-roam/v1/web";
import { AtAGlanceView } from "./at-a-glance-app.tsx";
import { AtAGlanceApp } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: AtAGlanceApp,
		title: messages.message("app"),
		icon: InboxIcon,
		component: AtAGlanceView,
	});
	self.contribute(Translations, messages.translations);
});
