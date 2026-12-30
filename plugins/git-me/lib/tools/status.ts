import { Type, type Static } from "../type.ts";
import type { AgentToolResult, ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { gitStatus, resolveCwd } from "../git.ts";
import { toToolResult, type GitDetails } from "../result.ts";
import {
  GIT_STATUS_TITLE,
  GIT_STATUS_DESCRIPTION,
  GIT_STATUS_MAX_LINES_DESCRIPTION,
  CWD_DESCRIPTION,
} from "../prompts.ts";

const Params = Type.Object({
  max_lines: Type.Optional(
    Type.Integer({
      description: GIT_STATUS_MAX_LINES_DESCRIPTION,
      minimum: 1,
      maximum: 5000,
    }),
  ),
  cwd: Type.Optional(Type.String({ description: CWD_DESCRIPTION })),
});

export const statusTool: ToolDefinition<typeof Params, GitDetails> = {
  name: "git_status",
  label: GIT_STATUS_TITLE,
  description: GIT_STATUS_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId: string,
    params: Static<typeof Params>,
    _signal,
    _onUpdate,
    ctx,
  ): Promise<AgentToolResult<GitDetails>> {
    const cwd = resolveCwd(params.cwd, ctx.cwd);
    const text = gitStatus(cwd, params.max_lines ?? 200);
    return toToolResult(text);
  },
};
