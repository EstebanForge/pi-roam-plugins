// The approval card's form: the call's details, the editable draft when the tool has one, and Approve / Decline. The
// edited text goes back in the answer and the gate writes it into the tool's arguments.

import { Button, Field, Form, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type ApprovalAnswer, type ApprovalInput } from "./schema.ts";

type Input = Static<typeof ApprovalInput>;
type Answer = Static<typeof ApprovalAnswer>;

/** The approval card's form, registered on a plugin's approval request with `requestForm`. */
export function ApprovalForm({
	input,
	canAnswer,
	pending,
	failed,
	draft,
	setDraft,
	answer,
	decline,
}: RequestFormProps<Input, Answer>) {
	const editable = typeof input.draft === "string";
	const [text, setText] = useState(draft?.text ?? input.draft ?? "");
	const change = (value: string) => {
		setText(value);
		setDraft({ allow: true, text: value });
	};
	const approve = () => {
		if (!canAnswer || pending) return;
		void answer(editable ? { allow: true, text } : { allow: true });
	};
	return (
		<Form onFormSubmit={approve}>
			<Stack align="stretch" gap="small">
				{input.summary === "" ? null : (
					<pre data-approval-details="" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
						{input.summary}
					</pre>
				)}
				{editable ? (
					<Field.Root>
						<TextArea
							aria-label={input.draftLabel ?? "Draft"}
							disabled={pending}
							onValueChange={change}
							rows={8}
							value={text}
						/>
					</Field.Root>
				) : null}
				{failed ? <Text>Could not send the answer. Try again.</Text> : null}
				{canAnswer ? (
					<Stack align="stretch" gap="xxSmall">
						<Button disabled={pending} pending={pending} type="submit">
							Approve
						</Button>
						<Button disabled={pending} onClick={() => void decline()} type="button">
							Decline
						</Button>
					</Stack>
				) : null}
			</Stack>
		</Form>
	);
}
