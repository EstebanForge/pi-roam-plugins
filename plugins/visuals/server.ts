// The list the page reads.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { AwakeSessions } from "./sessions.ts";

export default defineFacet((host) => serveSelections(host, [AwakeSessions]));
