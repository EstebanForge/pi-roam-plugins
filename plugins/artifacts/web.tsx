// The artifacts plugin's web facet: the Artifacts pane as a side entry of a session view (`SessionParts`), the
// artifact tool's card in the transcript, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon } from "@earendil-works/pi-roam/v1/web";
import { type CardArgs, SessionParts, sidePart, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ArtifactItem } from "./artifact-item.tsx";
import { ArtifactsPaneView } from "./artifacts-pane.tsx";
import { artifactsRoute } from "./artifacts-route.ts";
import { ArtifactsPane } from "./contract.web.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: ArtifactsPane,
			title: messages.message("title"),
			icon: AutoAwesomeIcon,
			component: ArtifactsPaneView,
			route: artifactsRoute,
			// The selected artifact and the image slideshow's place are the pane's own: kept mounted while another view shows.
			keepMounted: true,
		}),
	]);
	toolCard(self, "artifact", {
		// Each call shows as a row of its own: "Open artifact: <title>", opening it in the Artifacts pane.
		standalone: true,
		item: ArtifactItem,
		describe: (call) => {
			const title = titleOf(call.args);
			return {
				kind: "edit",
				verb: title === undefined ? messages.message("cardPresented") : messages.message("cardPresentedTitle", title),
			};
		},
		running: (call) => {
			const title = titleOf(call.args);
			return {
				kind: "edit",
				verb: title === undefined ? messages.message("cardPresenting") : messages.message("cardPresentingTitle", title),
			};
		},
	});
	self.contribute(Translations, messages.translations);
});

/** The artifact's title from the model's arguments, when they are whole and name one. */
function titleOf(args: CardArgs): string | undefined {
	if (args.kind !== "object") return undefined;
	const title = args.value.title;
	return typeof title === "string" && title.trim() !== "" ? title.trim() : undefined;
}
