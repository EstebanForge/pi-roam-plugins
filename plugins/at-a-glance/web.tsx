import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { appView, InboxIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { AtAGlanceAppView, AtAGlanceBoardView } from "./at-a-glance-app.tsx";
import { AtAGlanceApp, AtAGlanceBoard, BoardView } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	appView(self, {
		id: AtAGlanceApp,
		title: messages.message("app"),
		icon: InboxIcon,
		component: AtAGlanceAppView,
	});
	thingPage(self, AtAGlanceBoard, {
		title: messages.message("app"),
		icon: InboxIcon,
		views: [
			{
				id: BoardView,
				title: messages.message("app"),
				area: "main",
				component: AtAGlanceBoardView,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
