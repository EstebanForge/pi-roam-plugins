// The sessions that wait for the person reading, as Pi's own sidebar marks them: a question, a failure, an answer they
// haven't seen. Each person's own, and only those they are let in on.
import { anyOf, attention, unread } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { repliesPlugin } from "./plugin.ts";

export const WaitsForMe = repliesPlugin.selection("waits-for-me", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: anyOf(attention("failed", "needs-you"), unread(ReadAt, SessionSummary.field("answeredAt"))),
	sort: [{ by: "touchedAt", dir: "asc" }],
});
