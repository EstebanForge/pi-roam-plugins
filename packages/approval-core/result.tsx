// The transcript result card of an approved write: what the call did, in one line, with a link to the created or
// updated resource in the browser. The parsing lives in `result-info.ts`; this file is the React row.

import { FileCard } from "@earendil-works/elanor-react";
import { CheckIcon, OpenInNewIcon } from "@earendil-works/pi-roam/v1/web";
import type { ToolCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { parseApprovalResult } from "./result-info.ts";
import styles from "./result.module.css";

/** The tool card's `result`: the call's success line and a clickable link to the resource, once it succeeded. */
export function ApprovalResultCard({ call }: { readonly call: ToolCall }) {
	if (call.status !== "done") return null;
	// A result that reports `ok: false` (the engine refused or removed nothing) is not a success card.
	const details = call.details;
	if (typeof details === "object" && details !== null && (details as Record<string, unknown>).ok === false) return null;
	const parsed = parseApprovalResult(call.output, call.details);
	if (parsed === undefined) return null;
	const { message, url } = parsed;
	return (
		<FileCard.Root className={styles.card} data-approval-result="">
			<FileCard.Icon>
				<CheckIcon />
			</FileCard.Icon>
			<FileCard.Title
				render={
					url === undefined ? undefined : (
						<a href={url} rel="noopener noreferrer" target="_blank">
							{message}
						</a>
					)
				}
			>
				{message}
			</FileCard.Title>
			{url === undefined ? null : (
				<>
					<FileCard.Description className={styles.link} data-selectable="">
						{url}
					</FileCard.Description>
					<FileCard.Actions>
						<a
							aria-label={`Open in browser: ${message}`}
							className={styles.open}
							href={url}
							rel="noopener noreferrer"
							target="_blank"
						>
							<span>Open</span>
							<OpenInNewIcon />
						</a>
					</FileCard.Actions>
				</>
			)}
		</FileCard.Root>
	);
}
