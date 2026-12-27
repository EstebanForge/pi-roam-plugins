// The artifact tool's row in the transcript: a FileCard that opens the declared artifact in the Artifacts side pane at
// once (`useSessionSide().open(ArtifactsPane, id)`), without going through the pane's list.

import { FileCard, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { idOf } from "@earendil-works/pi-roam/v1";
import { AutoAwesomeIcon, OpenInFullIcon, useMessages, useThings } from "@earendil-works/pi-roam/v1/web";
import { useSessionSide, type CardArgs, type ItemCall } from "@earendil-works/pi-roam/v1/web/transcript";
import { ArtifactKind, type ArtifactId } from "./contract.ts";
import { ArtifactsPane } from "./contract.web.ts";
import { messages } from "./messages.ts";

/** The artifact a finished call declared: its `details` (the run's call), else its `subject` (a settled script's call). */
export function artifactIdOf(call: ItemCall): ArtifactId | undefined {
	const details = call.details;
	if (typeof details === "object" && details !== null && !Array.isArray(details)) {
		const record = details as Record<string, unknown>;
		if (record.ok === true && typeof record.artifact === "string") return record.artifact as ArtifactId;
	}
	const subject = call.subject;
	if (typeof subject === "object" && subject !== null && !Array.isArray(subject)) {
		const artifact = (subject as Record<string, unknown>).artifact;
		if (typeof artifact === "string") return artifact as ArtifactId;
	}
	return undefined;
}

/** The title the model gave, from whole arguments. */
function titleOf(args: CardArgs): string | undefined {
	if (args.kind !== "object") return undefined;
	const title = args.value.title;
	return typeof title === "string" && title.trim() !== "" ? title.trim() : undefined;
}

/** One artifact call's row: "Open artifact: <title>", opening it in the Artifacts pane. */
export function ArtifactItem({ call }: { readonly call: ItemCall }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const listed = useThings(call.session, { kind: ArtifactKind });
	const id = call.status === "done" ? artifactIdOf(call) : undefined;
	const listedName =
		id === undefined || listed.kind !== "ready"
			? undefined
			: listed.rows.flatMap((row) => {
					const rowId = idOf(ArtifactKind, row);
					return rowId === id ? [row.name] : [];
				})[0];
	const title = listedName ?? titleOf(call.args);
	if (id === undefined) {
		const failed = call.status === "error" || call.status === "interrupted" || call.status === "cancelled";
		return (
			<FileCard.Root data-artifact-item={call.status}>
				<FileCard.Icon>
					<AutoAwesomeIcon />
				</FileCard.Icon>
				<FileCard.Title>{failed ? t("cardFailed") : t("cardPresenting")}</FileCard.Title>
				{failed && call.error !== undefined ? <FileCard.Description>{call.error}</FileCard.Description> : null}
			</FileCard.Root>
		);
	}
	const label = title === undefined ? t("openArtifactFallback") : t("openArtifact", title);
	const open = side === undefined ? undefined : () => side.open(ArtifactsPane, id);
	return (
		<FileCard.Root data-artifact-item={id}>
			<FileCard.Icon>
				<AutoAwesomeIcon />
			</FileCard.Icon>
			{/* A press anywhere on the row opens the artifact; the button beside it does the same, named. */}
			<FileCard.Title render={open === undefined ? undefined : <button onClick={open} type="button" />}>{label}</FileCard.Title>
			{open === undefined ? null : (
				<FileCard.Actions>
					<Tooltip.Root>
						<Tooltip.Trigger
							render={
								<IconButton aria-label={label} hierarchy="tertiary" onClick={open}>
									<OpenInFullIcon />
								</IconButton>
							}
						/>
						<Tooltip.Portal>
							<Tooltip.Positioner>
								<Tooltip.Popup>{label}</Tooltip.Popup>
							</Tooltip.Positioner>
						</Tooltip.Portal>
					</Tooltip.Root>
				</FileCard.Actions>
			)}
		</FileCard.Root>
	);
}
