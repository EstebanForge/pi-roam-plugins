import { Type } from "../type.ts";
import type { AgentToolResult, ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { gitCurrentBranch, resolveCwd } from "../git.ts";
import { toToolResult, type GitDetails } from "../result.ts";
import {
  GIT_CURRENT_BRANCH_TITLE,
  GIT_CURRENT_BRANCH_DESCRIPTION,
  CWD_DESCRIPTION,
} from "../prompts.ts";

const Params = Type.Object({
  cwd: Type.Optional(Type.String({ description: CWD_DESCRIPTION })),
});

export const currentBranchTool: ToolDefinition<typeof Params, GitDetails> = {
  name: "git_current_branch",
  label: GIT_CURRENT_BRANCH_TITLE,
  description: GIT_CURRENT_BRANCH_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId,
    params,
    _signal,
    _onUpdate,
    ctx,
  ): Promise<AgentToolResult<GitDetails>> {
    const cwd = resolveCwd(params.cwd, ctx.cwd);
    const branch = gitCurrentBranch(cwd);
    return toToolResult(branch || "(not inside a git repository)");
  },
};
