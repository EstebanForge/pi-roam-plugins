// The replies on the page: a part of every composer, their switch in a conversation's menu, and the texts.
import { collect, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { Components, pageHold } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { ARCHIVES } from "./archive.tsx";
import { offered } from "./contract.web.ts";
import { SaysDone } from "./done.tsx";
import { messages } from "./messages.ts";
import { OPENS } from "./opens.tsx";
import { PASTES } from "./paste.tsx";
import { ReplyPills } from "./pills.tsx";
import { repliesPlugin } from "./plugin.ts";
import { KeepsChoice, SWITCH } from "./switch.tsx";

export default defineFacet((_host, self) => {
	collect(self, Components, offered([PASTES, ARCHIVES, ...OPENS]));
	composerPart(self, { slot: "below", part: repliesPlugin.id("pills"), component: ReplyPills });
	pageHold(self, KeepsChoice);
	pageHold(self, SaysDone);
	self.contribute(CodingRailActions, SWITCH);
	self.contribute(Translations, messages.translations);
});
