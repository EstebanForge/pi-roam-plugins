// The memory_delete approval card: what will be removed, the reason, and Approve / Decline.

import { Button, Form, Stack, Text } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { MemoryDeleteApproval } from "./contract.ts";

type Input = Static<typeof MemoryDeleteApproval.input>;
type Answer = Static<typeof MemoryDeleteApproval.answer>;

export function DeleteForm({ input, canAnswer, pending, failed, answer, decline }: RequestFormProps<Input, Answer>) {
	const approve = () => {
		if (!canAnswer || pending) return;
		void answer({ allow: true });
	};
	return (
		<Form onFormSubmit={approve}>
			<Stack align="stretch" gap="small">
				<Text>This is permanent and audited. Confirm only if you asked for it.</Text>
				<pre data-delete-details="" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
					{[
						`kind: ${input.kind}`,
						`id: ${input.id}`,
						...(input.observationIds ? [`observations: ${input.observationIds}`] : []),
						`reason: ${input.reason ?? "(none given)"}`,
					].join("\n")}
				</pre>
				{failed ? <Text>Could not send the answer. Try again.</Text> : null}
				{canAnswer ? (
					<Stack align="stretch" gap="xxSmall">
						<Button disabled={pending} pending={pending} type="submit">
							Delete
						</Button>
						<Button disabled={pending} onClick={() => void decline()} type="button">
							Cancel
						</Button>
					</Stack>
				) : null}
			</Stack>
		</Form>
	);
}
