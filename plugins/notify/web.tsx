// Notifications on the page.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { preferenceView } from "@earendil-works/pi-roam/v1/web/preferences";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { Choices } from "./contract.ts";
import { Here } from "./here.tsx";
import { messages } from "./messages.ts";
import { MUTE } from "./mute.tsx";
import { Offer } from "./offer.tsx";
import { notifyPlugin } from "./plugin.ts";
import { NotifyRows } from "./settings.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, Here);
	composerPart(self, { slot: "below", part: notifyPlugin.id("offer"), component: Offer });
	preferenceView(self, {
		preference: Choices,
		title: messages.message("device"),
		group: messages.message("notifications"),
		component: NotifyRows,
	});
	self.contribute(CodingRailActions, MUTE);
	self.contribute(Translations, messages.translations);
});
