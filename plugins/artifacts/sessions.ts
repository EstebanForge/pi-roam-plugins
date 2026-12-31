// The sessions there is something to say of now, for the cards that name one (`session-card.tsx`): at work, waiting for the
// person, failed, or with an answer they haven't seen. Any other rests.
import { anyOf, attention, unread } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { artifactsPlugin } from "./plugin.ts";

export const AwakeSessions = artifactsPlugin.selection("awake", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: anyOf(attention("working", "failed", "needs-you"), unread(ReadAt, SessionSummary.field("answeredAt"))),
	sort: [{ by: "touchedAt", dir: "desc" }],
});
