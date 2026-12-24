// The questionnaire card's form: one block per question (header chip, question, option buttons with descriptions,
// a preview of the chosen option when it has one, a "Type something." text area and a note), a global note, Submit
// answers and Cancel. Partial submissions are allowed; a blank question is reported as unanswered to the model.

import { Button, Chip, Field, Form, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { AskUserQuestion, type AnswerItem, type QuestionnaireInput } from "./contract.ts";

type Input = Static<typeof AskUserQuestion.input>;
type Answer = Static<typeof AskUserQuestion.answer>;

type FormState = {
	readonly selected: Readonly<Record<number, readonly string[]>>;
	readonly custom: Readonly<Record<number, string>>;
	readonly notes: Readonly<Record<number, string>>;
	readonly globalNote: string;
};

const EMPTY: FormState = { selected: {}, custom: {}, notes: {}, globalNote: "" };

function stateFromDraft(draft: Answer | undefined): FormState {
	if (draft === undefined) return EMPTY;
	const selected: Record<number, string[]> = {};
	const custom: Record<number, string> = {};
	const notes: Record<number, string> = {};
	for (const item of draft.answers) {
		const i = item.questionIndex;
		if (item.kind === "multi") {
			selected[i] = [...(item.selected ?? [])];
			if (typeof item.answer === "string") custom[i] = item.answer;
		} else if (item.kind === "option" && typeof item.answer === "string") {
			selected[i] = [item.answer];
		} else if (item.kind === "custom" && typeof item.answer === "string") {
			custom[i] = item.answer;
		}
		if (typeof item.notes === "string") notes[i] = item.notes;
	}
	return { selected, custom, notes, globalNote: draft.globalNote ?? "" };
}

/** The answer the form submits: one item per answered question, plus the global note. */
export function buildAnswer(input: QuestionnaireInput, state: FormState): Answer {
	const answers: AnswerItem[] = [];
	for (let i = 0; i < input.questions.length; i++) {
		const question = input.questions[i];
		if (question === undefined) continue;
		const chosen = state.selected[i] ?? [];
		const custom = (state.custom[i] ?? "").trim();
		const note = (state.notes[i] ?? "").trim();
		let item: AnswerItem | undefined;
		if (question.multiSelect === true) {
			if (chosen.length > 0 || custom !== "") {
				item = { questionIndex: i, question: question.question, kind: "multi", answer: custom === "" ? null : custom, selected: [...chosen] };
			}
		} else if (custom !== "") {
			item = { questionIndex: i, question: question.question, kind: "custom", answer: custom };
		} else if (chosen.length > 0) {
			const label = chosen[0] as string;
			const option = question.options.find((o) => o.label === label);
			item = {
				questionIndex: i,
				question: question.question,
				kind: "option",
				answer: label,
				...(typeof option?.preview === "string" ? { preview: option.preview } : {}),
			};
		}
		if (item === undefined && note !== "") {
			// A note on a blank question is kept: the answer shows the placeholder and the note reaches the model.
			item = { questionIndex: i, question: question.question, kind: "custom", answer: null, notes: note };
		}
		if (item !== undefined && note !== "") item = { ...item, notes: note };
		if (item !== undefined) answers.push(item);
	}
	return {
		answers,
		cancelled: false,
		...(state.globalNote.trim() === "" ? {} : { globalNote: state.globalNote.trim() }),
	};
}

export function QuestionnaireForm({ input, canAnswer, pending, failed, draft, setDraft, answer, decline }: RequestFormProps<Input, Answer>) {
	const [state, setState] = useState<FormState>(() => stateFromDraft(draft));
	const update = (next: FormState) => {
		setState(next);
		setDraft(buildAnswer(input, next));
	};
	const toggle = (index: number, label: string, multiSelect: boolean) => {
		const current = state.selected[index] ?? [];
		const selected = multiSelect
			? current.includes(label)
				? current.filter((l) => l !== label)
				: [...current, label]
			: current.includes(label) && (state.custom[index] ?? "") === ""
				? []
				: [label];
		// Single-select: clicking an option replaces the typed custom answer, and typing clears the option below.
		update({
			...state,
			selected: { ...state.selected, [index]: selected },
			...(multiSelect ? {} : { custom: { ...state.custom, [index]: "" } }),
		});
	};
	const submit = () => {
		if (!canAnswer || pending) return;
		void answer(buildAnswer(input, state));
	};
	return (
		<Form onFormSubmit={submit}>
			<Stack align="stretch" gap="small">
				{input.questions.map((question, index) => {
					const chosen = state.selected[index] ?? [];
					const custom = state.custom[index] ?? "";
					const multiSelect = question.multiSelect === true;
					const previewOption = multiSelect || custom !== "" ? undefined : question.options.find((o) => chosen.includes(o.label) && typeof o.preview === "string");
					return (
						<Stack align="stretch" gap="xxSmall" key={`${index}:${question.header}`}>
							<Chip.Root density="compact" variant="soft">
								<Chip.Label>{question.header}</Chip.Label>
							</Chip.Root>
							<Text>{question.question}</Text>
							{question.options.map((option) => (
								<Stack align="stretch" gap="xxSmall" key={option.label}>
									<Button
										disabled={pending}
										hierarchy={chosen.includes(option.label) ? "primary" : "secondary"}
										onClick={() => toggle(index, option.label, multiSelect)}
										type="button"
									>
										{option.label}
									</Button>
									<Text>{option.description}</Text>
								</Stack>
							))}
							{previewOption !== undefined ? (
								<pre data-question-preview="" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
									{previewOption.preview}
								</pre>
							) : null}
							<Field.Root>
								<TextArea
									aria-label={`Type something. (${question.header})`}
									disabled={pending}
									onValueChange={(value: string) =>
										update({
											...state,
											custom: { ...state.custom, [index]: value },
											...(multiSelect || value === "" ? {} : { selected: { ...state.selected, [index]: [] } }),
										})
									}
									placeholder="Type something."
									rows={2}
									value={custom}
								/>
							</Field.Root>
							<Field.Root>
								<TextArea
									aria-label={`Note for ${question.header}`}
									disabled={pending}
									onValueChange={(value: string) => update({ ...state, notes: { ...state.notes, [index]: value } })}
									placeholder="Note (optional)"
									rows={1}
									value={state.notes[index] ?? ""}
								/>
							</Field.Root>
						</Stack>
					);
				})}
				<Field.Root>
					<TextArea
						aria-label="Global note"
						disabled={pending}
						onValueChange={(value: string) => update({ ...state, globalNote: value })}
						placeholder="Global note (optional)"
						rows={2}
						value={state.globalNote}
					/>
				</Field.Root>
				{failed ? <Text>Could not send the answer. Try again.</Text> : null}
				{canAnswer ? (
					<Stack align="stretch" gap="xxSmall">
						<Button disabled={pending} pending={pending} type="submit">
							Submit answers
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
