import { Type, type Static } from "../type.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import type { AgentToolResult, ToolDefinition } from "@estebanforge/pi-roam-session-core";
import { slackGet, slackDownload } from "../api.ts";
import { toToolResult, errorText, type SlackDetails } from "../result.ts";
import { formatDownloadedFile } from "../format.ts";
import type { SlackFileInfo } from "../types.ts";
import {
  DOWNLOAD_FILE_TITLE,
  DOWNLOAD_FILE_DESCRIPTION,
  DOWNLOAD_FILE_ID_DESCRIPTION,
} from "../prompts.ts";

const Params = Type.Object({
  file_id: Type.String({ description: DOWNLOAD_FILE_ID_DESCRIPTION }),
});

// Slack returns snake_case keys; SlackFileInfo in types.ts now mirrors them.
interface FileInfoResponse {
  ok: boolean;
  file?: SlackFileInfo;
}

const TMP_DIR = join(tmpdir(), "pi-slack-me");

// Download a shared file to a temp dir and return the local path. Slack stores
// files at url_private / url_private_download, both requiring the bearer token.
// We preserve the original extension so the `read` tool picks the right viewer.
export const downloadFileTool: ToolDefinition<typeof Params, SlackDetails> = {
  name: "slack_download_file",
  label: DOWNLOAD_FILE_TITLE,
  description: DOWNLOAD_FILE_DESCRIPTION,
  parameters: Params,
  async execute(
    _toolCallId: string,
    params: Static<typeof Params>,
  ): Promise<AgentToolResult<SlackDetails>> {
    try {
      const infoResp = await slackGet<FileInfoResponse>("files.info", {
        query: { file: params.file_id },
      });
      const file = infoResp.file;
      if (!file) {
        return toToolResult(`Slack: no file found with id ${params.file_id}.`);
      }

      const downloadUrl = file.url_private_download ?? file.url_private;
      if (!downloadUrl) {
        return toToolResult(
          `Slack: file ${params.file_id} has no downloadable URL (it may have been removed or is stored externally).`,
        );
      }

      const buf = await slackDownload(downloadUrl);
      await mkdir(TMP_DIR, { recursive: true });
      // Slack's file name and type come from other people: keep only safe characters and no path separators.
      const ext = /^[A-Za-z0-9]{1,10}$/.test(file.filetype ?? "") ? `.${file.filetype}` : "";
      const safe = (file.name ?? "").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
      const base = safe || params.file_id.replace(/[^A-Za-z0-9._-]+/g, "_");
      const localPath = join(TMP_DIR, `${base}-${randomBytes(4).toString("hex")}${ext}`);
      await writeFile(localPath, Buffer.from(buf));

      return toToolResult(formatDownloadedFile(file, localPath));
    } catch (err) {
      return toToolResult(errorText(err));
    }
  },
};
