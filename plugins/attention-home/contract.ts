import { attention, unread } from "@earendil-works/pi-roam/v1";
import { ReadAt, SessionSummary, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { attentionHomePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const AttentionHomeApp = attentionHomePlugin.app("app");

export const ActiveSessions = attentionHomePlugin.selection("active-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: attention("failed", "working"),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const UnreadSessions = attentionHomePlugin.selection("unread-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	where: unread(ReadAt, SessionSummary.field("answeredAt")),
	sort: [{ by: "touchedAt", dir: "desc" }],
});

export const RecentSessions = attentionHomePlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "below",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
