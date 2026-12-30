import { Type, type Static } from "../type.ts";
import type { AgentToolResult, ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { slackPost, SlackApiError } from "../api.ts";
import { parseBlocksParam } from "../blocks.ts";
import { toToolResult, errorText, type SlackDetails } from "../result.ts";
import { slackPermalink, withUrlLine } from "../permalink.ts";
import {
  UPDATE_MESSAGE_TITLE,
  UPDATE_MESSAGE_DESCRIPTION,
  UPDATE_MESSAGE_CHANNEL_DESCRIPTION,
  UPDATE_MESSAGE_TS_DESCRIPTION,
  UPDATE_MESSAGE_TEXT_DESCRIPTION,
  UPDATE_MESSAGE_BLOCKS_DESCRIPTION,
} from "../prompts.ts";

// Edit the text of a message you previously posted. chat.update with a user
// token can only touch your own messages; Slack rejects edits to others'
// messages with cant_update_message.

const Params = Type.Object({
  channel: Type.String({ description: UPDATE_MESSAGE_CHANNEL_DESCRIPTION }),
  ts: Type.String({ description: UPDATE_MESSAGE_TS_DESCRIPTION }),
  text: Type.String({ description: UPDATE_MESSAGE_TEXT_DESCRIPTION, minLength: 1 }),
  blocks: Type.Optional(Type.String({ description: UPDATE_MESSAGE_BLOCKS_DESCRIPTION })),
});

interface ChatUpdateResponse {
  ok: boolean;
  channel?: string;
  ts?: string;
  text?: string;
}

export const updateMessageTool: ToolDefinition<typeof Params, SlackDetails> = {
  name: "slack_update_message",
  label: UPDATE_MESSAGE_TITLE,
  description: UPDATE_MESSAGE_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId: string,
    params: Static<typeof Params>,
    _signal,
    _onUpdate,
    ctx,
  ): Promise<AgentToolResult<SlackDetails>> {
    // Blocks: parse + shape-check BEFORE the review dialog so a doomed edit
    // never reaches the user's attention. chat.update replaces the body, so
    // blocks swap out the rich rendering while text stays the fallback copy.
    const parsed = parseBlocksParam(params.blocks);
    if (parsed.error) {
      return toToolResult(`Slack: refused to edit - ${parsed.error}`);
    }

    const text = params.text;

    try {
      const body: Record<string, unknown> = { channel: params.channel, ts: params.ts, text };
      if (parsed.blocks) body.blocks = parsed.blocks;
      await slackPost<ChatUpdateResponse>("chat.update", { body });
      const url = await slackPermalink(params.channel, params.ts);
      return toToolResult(
        withUrlLine(`Slack: message ${params.ts} updated in ${params.channel}.`, url),
      );
    } catch (err) {
      if (err instanceof SlackApiError && err.code === "cant_update_message") {
        return toToolResult(
          `Slack: cannot edit ${params.ts} - only messages you authored can be edited with a user token. The ts may belong to another user.`,
        );
      }
      if (err instanceof SlackApiError && err.isAuthError) {
        return toToolResult(
          `Slack: cannot edit - token is invalid or lacks the chat:write scope. ${err.message}`,
        );
      }
      return toToolResult(errorText(err));
    }
  },
};
