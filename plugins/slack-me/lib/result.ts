import type { AgentToolResult } from "@estebanforge/pi-roam-session-core";

export type SlackDetails = undefined;

export function toToolResult(text: string): AgentToolResult<undefined> {
  return {
    content: [{ type: "text", text }],
    details: undefined,
  };
}

// Single error formatter shared across every tool. All Slack errors (auth,
// network, HTTP, logical {ok:false}) are caught at the tool boundary and
// converted to readable text rather than thrown - the agent sees a single,
// actionable message instead of a stack trace.
export function errorText(err: unknown): string {
  if (err instanceof Error) {
    return `Slack error: ${err.message}`;
  }
  return "Slack error: unknown failure.";
}
