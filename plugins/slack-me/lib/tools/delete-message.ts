import { Type, type Static } from "../type.ts";
import type { AgentToolResult, ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { slackPost, SlackApiError } from "../api.ts";
import { toToolResult, errorText, type SlackDetails } from "../result.ts";
import {
  DELETE_MESSAGE_TITLE,
  DELETE_MESSAGE_DESCRIPTION,
  DELETE_MESSAGE_CHANNEL_DESCRIPTION,
  DELETE_MESSAGE_TS_DESCRIPTION,
} from "../prompts.ts";

// Delete a message as the calling user. chat.delete is irreversible, so this
// tool sets requireInteractive: the yes/no confirm runs even when the gate
// flag is off, and the call is refused in headless mode (no UI to confirm).

const Params = Type.Object({
  channel: Type.String({ description: DELETE_MESSAGE_CHANNEL_DESCRIPTION }),
  ts: Type.String({ description: DELETE_MESSAGE_TS_DESCRIPTION }),
});

interface ChatDeleteResponse {
  ok: boolean;
  channel?: string;
  ts?: string;
}

export const deleteMessageTool: ToolDefinition<typeof Params, SlackDetails> = {
  name: "slack_delete_message",
  label: DELETE_MESSAGE_TITLE,
  description: DELETE_MESSAGE_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId: string,
    params: Static<typeof Params>,
    _signal,
    _onUpdate,
    ctx,
  ): Promise<AgentToolResult<SlackDetails>> {
    try {
      await slackPost<ChatDeleteResponse>("chat.delete", {
        body: { channel: params.channel, ts: params.ts },
      });
      return toToolResult(
        `Slack: message ${params.ts} deleted from ${params.channel} (permanent).`,
      );
    } catch (err) {
      if (err instanceof SlackApiError && err.isAuthError) {
        return toToolResult(
          `Slack: cannot delete - token is invalid or lacks the chat:write scope. ${err.message}`,
        );
      }
      return toToolResult(errorText(err));
    }
  },
};
