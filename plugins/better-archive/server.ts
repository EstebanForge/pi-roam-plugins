import { defineFacet } from "@earendil-works/pi-roam/v1";
import { PageHeadScripts, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ArchiveBoard } from "./contract.ts";

// The rail's built-in Archive fold stays in the DOM but folds its rows into the sidebar; this plugin replaces it
// with a link to the board, so the fold is hidden. Injected from the plugin (not the theme) so turning this plugin
// off brings the fold back.
const HIDE_BUILT_IN_ARCHIVE = `(() => {
	const css = ${JSON.stringify("[data-coding-rail] [data-coding-archive] { display: none; }")};
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})();`;

export default defineFacet((host, self) => {
	// Serving the kind is what registers it on the server, so its seed (one fixed thing in Pi) is made.
	thingServer(host, ArchiveBoard, { implement: () => ({}) });
	self.contribute(PageHeadScripts, { source: HIDE_BUILT_IN_ARCHIVE, when: "always" });
});
