// Best-effort permalink for a Slack message: chat.getPermalink when the token may call it, else the workspace URL
// from auth.test with the channel and ts. A missing link never fails the write that already succeeded.

import { slackGet } from "./api.ts";

let cachedWorkspaceUrl: string | undefined;

/** The message's permalink, or undefined when Slack does not give one. */
export async function slackPermalink(channel: string, ts: string): Promise<string | undefined> {
  if (!channel || !ts || ts === "(unknown)") return undefined;
  try {
    const res = await slackGet<{ ok: boolean; permalink?: string }>("chat.getPermalink", {
      query: { channel, message_ts: ts },
    });
    if (typeof res.permalink === "string" && res.permalink !== "") return res.permalink;
  } catch {
    // Missing scope or transient error: fall back to the workspace URL below.
  }
  const base = await workspaceUrl();
  if (!base) return undefined;
  return `${base.replace(/\/+$/, "")}/archives/${encodeURIComponent(channel)}/p${ts.replace(/\./g, "")}`;
}

async function workspaceUrl(): Promise<string | undefined> {
  if (cachedWorkspaceUrl !== undefined) return cachedWorkspaceUrl;
  try {
    const res = await slackGet<{ ok: boolean; url?: string }>("auth.test");
    if (typeof res.url === "string" && res.url !== "") {
      cachedWorkspaceUrl = res.url;
      return cachedWorkspaceUrl;
    }
  } catch {
    // No workspace URL available.
  }
  return undefined;
}

/** Appends a `url:` line to a write result's text when a permalink was found. */
export function withUrlLine(text: string, url: string | undefined): string {
  return url === undefined ? text : `${text}\n  url: ${url}`;
}
