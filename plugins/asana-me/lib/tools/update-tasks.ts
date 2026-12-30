import { Type, type Static } from "../type.ts";
import type {
  AgentToolResult,
  ToolDefinition,
} from "@estebanforge/pi-roam-session-core";
import { callAsana } from "../api.ts";
import { toToolResult, type AsanaDetails } from "../result.ts";
import type { AsanaTaskCompact } from "../types.ts";
import {
  UPDATE_TASKS_TITLE,
  UPDATE_TASKS_DESCRIPTION,
  UPDATE_TASKS_TASKS_DESCRIPTION,
} from "../prompts.ts";

// Batch task update. Each entry MUST carry a GID; only the fields supplied are
// mutated. `completed: true` is the closest thing Asana has to a "close task"
// verb and is what update_tasks should be called with for batch closures.
const TaskUpdate = Type.Object({
  gid: Type.String(),
  name: Type.Optional(Type.String()),
  notes: Type.Optional(Type.String()),
  completed: Type.Optional(Type.Boolean()),
  assignee: Type.Optional(Type.Union([Type.String(), Type.Literal("me")])),
  due_on: Type.Optional(Type.String()),
  start_on: Type.Optional(Type.String()),
  projects: Type.Optional(Type.Array(Type.String())),
  section: Type.Optional(Type.String()),
  parent: Type.Optional(Type.String()),
  followers: Type.Optional(Type.Array(Type.String())),
});

const Params = Type.Object({
  tasks: Type.Array(TaskUpdate, {
    description: UPDATE_TASKS_TASKS_DESCRIPTION,
    minItems: 1,
    maxItems: 50,
  }),
});

export const updateTasksTool: ToolDefinition<typeof Params, AsanaDetails> = {
  name: "asana_update_tasks",
  label: UPDATE_TASKS_TITLE,
  description: UPDATE_TASKS_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId: string,
    params: Static<typeof Params>,
    _signal,
    _onUpdate,
    ctx,
  ): Promise<AgentToolResult<AsanaDetails>> {
    const updated: AsanaTaskCompact[] = [];
    const failures: Array<{ gid: string; error: string }> = [];

    for (const spec of params.tasks) {
      const { gid, ...rest } = spec;
      // Drop undefined keys so PUT only carries the fields the agent wanted
      // to change. Asana silently ignores unknown keys, but a clean body
      // keeps idempotent retries safe.
      const body: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rest)) {
        if (v !== undefined) body[k] = v;
      }
      if (Object.keys(body).length === 0) {
        failures.push({
          gid,
          error:
            "no mutable fields supplied; pass at least one (e.g. completed: true).",
        });
        continue;
      }
      try {
        const task = await callAsana<AsanaTaskCompact>(
          "PUT",
          `/tasks/${encodeURIComponent(gid)}`,
          {
            query: { opt_fields: "name,completed,permalink_url" },
            body,
          },
        );
        updated.push(task);
      } catch (err) {
        failures.push({ gid, error: err instanceof Error ? err.message : String(err) });
      }
    }

    const lines: string[] = [];
    lines.push(
      `Asana: ${updated.length} of ${params.tasks.length} task${params.tasks.length === 1 ? "" : "s"} updated.`,
    );
    for (const t of updated) {
      const flag = t.completed ? " [completed]" : "";
      const url = t.permalink_url ? `\n  url: ${t.permalink_url}` : "";
      lines.push(`- ${t.name ?? "(untitled)"} (gid: ${t.gid})${flag}${url}`);
    }
    if (failures.length > 0) {
      lines.push("");
      lines.push(`Failures (${failures.length}):`);
      for (const f of failures) {
        lines.push(`- ${f.gid}: ${f.error}`);
      }
    }
    return toToolResult(lines.join("\n"));
  },
};
