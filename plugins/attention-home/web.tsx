import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, InboxIcon } from "@earendil-works/pi-roam/v1/web";
import { AttentionHomeView } from "./attention-home-app.tsx";
import { AttentionHomeApp } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: AttentionHomeApp,
		title: messages.message("app"),
		icon: InboxIcon,
		component: AttentionHomeView,
	});
	self.contribute(Translations, messages.translations);
});
