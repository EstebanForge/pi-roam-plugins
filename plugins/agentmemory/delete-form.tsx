// The memory_delete approval card: what will be removed, the reason, and Delete / Cancel.

import { Form, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { ApprovalActionBar, ApprovalMetadata, ApprovalWarning } from "@estebanforge/pi-roam-approval-core/form";
import { MemoryDeleteApproval } from "./contract.ts";

type Input = Static<typeof MemoryDeleteApproval.input>;
type Answer = Static<typeof MemoryDeleteApproval.answer>;

export function DeleteForm({ input, canAnswer, pending, failed, answer, decline }: RequestFormProps<Input, Answer>) {
	const approve = () => {
		if (!canAnswer || pending) return;
		void answer({ allow: true });
	};
	const rows = [
		{ label: "kind", value: input.kind },
		{ label: "id", value: input.id, mono: true },
		...(input.observationIds ? [{ label: "observations", value: input.observationIds, mono: true }] : []),
		{ label: "reason", value: input.reason ?? "(none given)" },
	];
	return (
		<Form onFormSubmit={approve}>
			<Stack align="stretch" gap="medium">
				<ApprovalWarning>This is permanent and audited. Confirm only if you asked for it.</ApprovalWarning>
				<ApprovalMetadata dataAttr="data-delete-details" rows={rows} />
				{failed ? <Text>Could not send the answer. Try again.</Text> : null}
				{canAnswer ? (
					<ApprovalActionBar
						approveLabel="Delete"
						declineLabel="Cancel"
						destructive
						onDecline={() => void decline()}
						pending={pending}
					/>
				) : null}
			</Stack>
		</Form>
	);
}
