// The questionnaire card's form: focused one-question-at-a-time flow with clean radio/checkbox option rows,
// keyboard shortcut hints (1-9) on desktop, expandable custom answer and note fields, optional preview pane,
// and a responsive Skip / Back / Next / Submit action bar.

import { Button, Field, Form, Text, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useRef, useState } from "react";
import type { AnswerItem, AskUserQuestion, QuestionnaireInput } from "./contract.ts";
import styles from "./questionnaire-form.module.css";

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

function isQuestionAnswered(state: FormState, index: number): boolean {
	return (
		(state.selected[index]?.length ?? 0) > 0 ||
		(state.custom[index]?.trim() ?? "") !== "" ||
		(state.notes[index]?.trim() ?? "") !== ""
	);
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

function CheckMark() {
	return (
		<svg aria-hidden="true" fill="none" height="12" viewBox="0 0 12 12" width="12">
			<path d="M2.5 6.2 5 8.7 9.5 3.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.75" />
		</svg>
	);
}

function PencilIcon() {
	return (
		<svg aria-hidden="true" className={styles.customIcon} fill="none" viewBox="0 0 16 16">
			<path
				d="M11.6 2.4a1.4 1.4 0 0 1 2 2L5.5 12.5 2 13.5l1-3.5 8.6-7.6Z"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.4"
			/>
		</svg>
	);
}

export function QuestionnaireForm({ input, canAnswer, pending, failed, draft, setDraft, answer, decline }: RequestFormProps<Input, Answer>) {
	const [state, setState] = useState<FormState>(() => stateFromDraft(draft));
	const [step, setStep] = useState(0);
	const [openCustom, setOpenCustom] = useState<Readonly<Record<number, boolean>>>(() => {
		const initial: Record<number, boolean> = {};
		const seeded = stateFromDraft(draft);
		for (const [k, v] of Object.entries(seeded.custom)) {
			if (v.trim() !== "") initial[Number(k)] = true;
		}
		return initial;
	});
	const [openNotes, setOpenNotes] = useState<Readonly<Record<number, boolean>>>(() => {
		const initial: Record<number, boolean> = {};
		const seeded = stateFromDraft(draft);
		for (const [k, v] of Object.entries(seeded.notes)) {
			if (v.trim() !== "") initial[Number(k)] = true;
		}
		return initial;
	});
	const [showGlobalNote, setShowGlobalNote] = useState(() => (draft?.globalNote ?? "").trim() !== "");
	const customRef = useRef<HTMLTextAreaElement | null>(null);

	const total = input.questions.length;
	const currentIndex = Math.min(Math.max(step, 0), Math.max(total - 1, 0));
	const question = input.questions[currentIndex];
	if (question === undefined) return null;

	const isLast = currentIndex >= total - 1;
	const chosen = state.selected[currentIndex] ?? [];
	const custom = state.custom[currentIndex] ?? "";
	const note = state.notes[currentIndex] ?? "";
	const multiSelect = question.multiSelect === true;
	const customExpanded = openCustom[currentIndex] === true || custom !== "";
	const noteExpanded = openNotes[currentIndex] === true || note !== "";
	const previewOption =
		multiSelect || custom !== ""
			? undefined
			: question.options.find((o) => chosen.includes(o.label) && typeof o.preview === "string");

	const update = (next: FormState) => {
		setState(next);
		setDraft(buildAnswer(input, next));
	};

	const toggle = (index: number, label: string, isMulti: boolean) => {
		const current = state.selected[index] ?? [];
		const selected = isMulti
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
			...(isMulti ? {} : { custom: { ...state.custom, [index]: "" } }),
		});
	};

	const expandCustom = () => {
		setOpenCustom((prev) => ({ ...prev, [currentIndex]: true }));
		requestAnimationFrame(() => customRef.current?.focus());
	};

	const submit = () => {
		if (!canAnswer || pending) return;
		if (!isLast) {
			setStep(currentIndex + 1);
			return;
		}
		void answer(buildAnswer(input, state));
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (!canAnswer || pending) return;
		const target = event.target as HTMLElement | null;
		if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.isContentEditable)) return;
		if (event.metaKey || event.ctrlKey || event.altKey) return;
		const digit = Number(event.key);
		if (!Number.isInteger(digit) || digit < 1) return;
		const option = question.options[digit - 1];
		if (option !== undefined) {
			event.preventDefault();
			toggle(currentIndex, option.label, multiSelect);
			return;
		}
		if (digit === question.options.length + 1) {
			event.preventDefault();
			expandCustom();
		}
	};

	const customShortcut = question.options.length + 1;

	return (
		<Form onFormSubmit={submit}>
			<div className={styles.root} onKeyDown={onKeyDown}>
				{total > 1 ? (
					<div className={styles.stepBar}>
						<div aria-label="Questions" className={styles.stepTabs} role="tablist">
							{input.questions.map((q, index) => {
								const active = index === currentIndex;
								const answered = isQuestionAnswered(state, index);
								const cls = active
									? `${styles.stepTab} ${styles.stepTabActive}`
									: answered
										? `${styles.stepTab} ${styles.stepTabDone}`
										: styles.stepTab;
								return (
									<button
										aria-selected={active}
										className={cls}
										key={`${index}:${q.header}`}
										onClick={() => setStep(index)}
										role="tab"
										type="button"
									>
										{q.header}
									</button>
								);
							})}
						</div>
						<span className={styles.stepCount}>
							{currentIndex + 1} / {total}
						</span>
					</div>
				) : null}

				<div className={styles.questionHeader}>
					<div className={styles.questionTitleRow}>
						<p className={styles.questionText}>{question.question}</p>
						<span className={styles.questionHint}>
							{multiSelect ? "Pick as many as you like" : "Pick one"}
						</span>
					</div>
				</div>

				<div
					aria-label={question.question}
					className={styles.optionList}
					role={multiSelect ? "group" : "radiogroup"}
				>
					{question.options.map((option, optionIndex) => {
						const selected = chosen.includes(option.label);
						const indicatorClass = multiSelect
							? selected
								? `${styles.indicatorCheck} ${styles.indicatorSelected}`
								: styles.indicatorCheck
							: selected
								? `${styles.indicatorRadio} ${styles.indicatorSelected}`
								: styles.indicatorRadio;
						return (
							<button
								aria-checked={selected}
								className={selected ? `${styles.optionRow} ${styles.optionRowSelected}` : styles.optionRow}
								disabled={pending}
								key={option.label}
								onClick={() => toggle(currentIndex, option.label, multiSelect)}
								role={multiSelect ? "checkbox" : "radio"}
								type="button"
							>
								<span aria-hidden="true" className={indicatorClass}>
									{selected ? (multiSelect ? <CheckMark /> : <span className={styles.radioDot} />) : null}
								</span>
								<span className={styles.optionBody}>
									<span className={styles.optionLabel}>{option.label}</span>
									{option.description !== "" ? (
										<span className={styles.optionDescription}>{option.description}</span>
									) : null}
								</span>
								<span aria-hidden="true" className={styles.shortcut}>
									{optionIndex + 1}
								</span>
							</button>
						);
					})}

					<div className={styles.customRow}>
						{customExpanded ? (
							<Field.Root>
								<TextArea
									aria-label={`Type your answer (${question.header})`}
									className={styles.textArea}
									disabled={pending}
									onValueChange={(value: string) =>
										update({
											...state,
											custom: { ...state.custom, [currentIndex]: value },
											...(multiSelect || value === "" ? {} : { selected: { ...state.selected, [currentIndex]: [] } }),
										})
									}
									placeholder="Type your answer..."
									ref={customRef}
									rows={2}
									value={custom}
								/>
							</Field.Root>
						) : (
							<button
								className={styles.customTrigger}
								disabled={pending}
								onClick={expandCustom}
								type="button"
							>
								<PencilIcon />
								<span className={styles.customTriggerLabel}>Type your answer</span>
								<span aria-hidden="true" className={styles.shortcut}>
									{customShortcut}
								</span>
							</button>
						)}
					</div>
				</div>

				{previewOption !== undefined ? (
					<pre className={styles.preview} data-question-preview="" data-selectable="">
						{previewOption.preview}
					</pre>
				) : null}

				{noteExpanded ? (
					<Field.Root>
						<TextArea
							aria-label={`Note for ${question.header}`}
							className={styles.textArea}
							disabled={pending}
							onValueChange={(value: string) =>
								update({ ...state, notes: { ...state.notes, [currentIndex]: value } })
							}
							placeholder="Note (optional)"
							rows={2}
							value={note}
						/>
					</Field.Root>
				) : null}

				{isLast && showGlobalNote ? (
					<Field.Root>
						<TextArea
							aria-label="Global note"
							className={styles.textArea}
							disabled={pending}
							onValueChange={(value: string) => update({ ...state, globalNote: value })}
							placeholder="Global note (optional)"
							rows={2}
							value={state.globalNote}
						/>
					</Field.Root>
				) : null}

				{!noteExpanded || (isLast && !showGlobalNote) ? (
					<div className={styles.noteToggleRow}>
						{!noteExpanded ? (
							<button
								className={styles.noteToggle}
								onClick={() => setOpenNotes((prev) => ({ ...prev, [currentIndex]: true }))}
								type="button"
							>
								+ Add note
							</button>
						) : null}
						{isLast && !showGlobalNote ? (
							<button
								className={styles.noteToggle}
								onClick={() => setShowGlobalNote(true)}
								type="button"
							>
								+ Global note
							</button>
						) : null}
					</div>
				) : null}

				{failed ? <Text className={styles.error}>Could not send the answer. Try again.</Text> : null}

				{canAnswer ? (
					<div className={styles.footer}>
						<Button
							className={styles.actionButton}
							disabled={pending}
							hierarchy="secondary"
							onClick={() => void decline()}
							type="button"
						>
							Skip
						</Button>
						<div className={styles.footerActions}>
							{currentIndex > 0 ? (
								<Button
									className={styles.actionButton}
									disabled={pending}
									hierarchy="secondary"
									onClick={() => setStep(currentIndex - 1)}
									type="button"
								>
									Back
								</Button>
							) : null}
							<Button
								className={styles.actionButton}
								disabled={pending}
								hierarchy="primary"
								pending={isLast && pending}
								type="submit"
							>
								{isLast ? "Submit" : "Next"}
							</Button>
						</div>
					</div>
				) : null}
			</div>
		</Form>
	);
}
