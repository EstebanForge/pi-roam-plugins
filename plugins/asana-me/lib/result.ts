import type { AgentToolResult } from "@estebanforge/pi-roam-session-core";

export type AsanaDetails = undefined;

export function toToolResult(text: string): AgentToolResult<undefined> {
  return {
    content: [{ type: "text", text }],
    details: undefined,
  };
}

// Single error formatter shared across every tool. All Asana errors (auth,
// network, HTTP, JSON parse) are caught at the tool boundary and converted to
// readable text rather than thrown - the agent sees a single, actionable
// message instead of a stack trace.
export function errorText(err: unknown): string {
  if (err instanceof Error) {
    return `Asana error: ${err.message}`;
  }
  return "Asana error: unknown failure.";
}
