import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { CATPPUCCIN_MOCHA_HEAD_SCRIPT } from "./head-script.ts";

export default defineFacet((_host, self) => {
	self.contribute(PageHeadScripts, { source: CATPPUCCIN_MOCHA_HEAD_SCRIPT, when: "always" });
});
