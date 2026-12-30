import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ActiveSessions, AtAGlanceBoard, RecentSessions, UnreadSessions } from "./contract.ts";

export default defineFacet((host) => {
	// Serving the kind is what registers it on the server, so its seed (one fixed thing in Pi) is made.
	thingServer(host, AtAGlanceBoard, { implement: () => ({}) });
	serveSelections(host, [ActiveSessions, UnreadSessions, RecentSessions]);
});
