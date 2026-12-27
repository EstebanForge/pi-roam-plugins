import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { ActiveSessions, RecentSessions, UnreadSessions } from "./contract.ts";

export default defineFacet((host) => {
	serveSelections(host, [ActiveSessions, UnreadSessions, RecentSessions]);
});
