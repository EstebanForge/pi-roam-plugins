// Shared mobile-first and desktop approval card components: structured metadata rows, warning callout,
// collapsible code/JSON blocks, editable draft area, and a responsive Approve / Decline action bar.

import { Button, Field, Form, Text, TextArea } from "@earendil-works/elanor-react";
import type { Static } from "@earendil-works/pi-roam/v1";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type CodeBlock, type DetailRow, isDestructiveTool, parseApprovalSummary } from "./details.ts";
import styles from "./form.module.css";
import type { ApprovalAnswer, ApprovalInput } from "./schema.ts";

type Input = Static<typeof ApprovalInput>;
type Answer = Static<typeof ApprovalAnswer>;

/** Compact key-value metadata grid with selectable values; stacks label above value on narrow viewports. */
export function ApprovalMetadata({
	rows,
	dataAttr,
}: {
	readonly rows: readonly DetailRow[];
	readonly dataAttr?: string;
}) {
	if (rows.length === 0) return null;
	return (
		<dl className={styles.metaGrid} {...(dataAttr ? { [dataAttr]: "" } : {})}>
			{rows.flatMap((row, index) => [
				<dt className={styles.metaLabel} key={`l-${index}-${row.label}`}>
					{row.label}
				</dt>,
				<dd
					className={row.mono ? `${styles.metaValue} ${styles.metaMono}` : styles.metaValue}
					data-selectable=""
					key={`v-${index}-${row.label}`}
					title={row.shortValue ? row.value : undefined}
				>
					{row.shortValue ?? row.value}
				</dd>,
			])}
		</dl>
	);
}

/** A code or JSON block, optionally collapsible so long payloads do not crowd the action buttons on mobile. */
function ApprovalCodeBlock({
	block,
	defaultOpen,
}: {
	readonly block: CodeBlock;
	readonly defaultOpen: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const lines = block.content.split("\n").length;
	const collapsible = lines > 5 || block.content.length > 320;
	if (!collapsible) {
		return (
			<pre className={`${styles.codeBlock} ${styles.codeStandalone}`} data-selectable="">
				{block.content}
			</pre>
		);
	}
	return (
		<div className={styles.disclosure}>
			<button
				aria-expanded={open}
				className={styles.disclosureToggle}
				onClick={() => setOpen((prev) => !prev)}
				type="button"
			>
				<span>{open ? `Hide ${block.label}` : `Show ${block.label}`}</span>
				<span>{lines} lines</span>
			</button>
			{open ? (
				<pre className={styles.codeBlock} data-selectable="">
					{block.content}
				</pre>
			) : null}
		</div>
	);
}

/** Structured summary block: warnings, metadata rows, and optional code/JSON blocks. */
export function ApprovalDetails({
	summary,
	collapseCode = false,
}: {
	readonly summary: string;
	readonly collapseCode?: boolean;
}) {
	const parsed = parseApprovalSummary(summary);
	if (parsed.warnings.length === 0 && parsed.rows.length === 0 && parsed.codeBlocks.length === 0) return null;
	return (
		<div className={styles.details} data-approval-details="">
			{parsed.warnings.map((warning, index) => (
				<p className={styles.warning} data-selectable="" key={`w-${index}`} role="alert">
					{warning}
				</p>
			))}
			<ApprovalMetadata rows={parsed.rows} />
			{parsed.codeBlocks.map((block, index) => (
				<ApprovalCodeBlock block={block} defaultOpen={!collapseCode} key={`c-${index}-${block.label}`} />
			))}
		</div>
	);
}

/** Shared warning callout for destructive approvals. */
export function ApprovalWarning({ children }: { readonly children: string }) {
	return (
		<p className={styles.warning} data-selectable="" role="alert">
			{children}
		</p>
	);
}

/** Responsive action bar: equal-width side-by-side buttons on mobile, right-aligned compact buttons on desktop. */
export function ApprovalActionBar({
	pending,
	approveLabel = "Approve",
	declineLabel = "Decline",
	destructive = false,
	onDecline,
}: {
	readonly pending: boolean;
	readonly approveLabel?: string;
	readonly declineLabel?: string;
	readonly destructive?: boolean;
	readonly onDecline: () => void;
}) {
	return (
		<div className={styles.actions}>
			<Button
				className={styles.actionButton}
				disabled={pending}
				hierarchy="secondary"
				onClick={onDecline}
				type="button"
			>
				{declineLabel}
			</Button>
			<Button
				className={styles.actionButton}
				disabled={pending}
				hierarchy="primary"
				pending={pending}
				semantic={destructive ? "negative" : undefined}
				type="submit"
			>
				{approveLabel}
			</Button>
		</div>
	);
}

/** The approval card's form, registered on a plugin's approval request with `requestForm`. */
export function ApprovalForm({
	input,
	compact,
	canAnswer,
	pending,
	failed,
	draft,
	setDraft,
	answer,
	decline,
}: RequestFormProps<Input, Answer>) {
	const editable = typeof input.draft === "string";
	const initialDraft = input.draft ?? "";
	const [text, setText] = useState(draft?.text ?? initialDraft);
	const edited = editable && text !== initialDraft;
	const destructive = isDestructiveTool(input.tool);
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
			<div className={styles.root}>
				<ApprovalDetails collapseCode={editable || compact} summary={input.summary} />
				{editable ? (
					<div className={styles.draftSection}>
						<div className={styles.draftHeader}>
							<span className={styles.draftLabel}>{input.draftLabel ?? "Draft"}</span>
							<span className={styles.draftHint}>{edited ? "Edited" : "Editable"}</span>
						</div>
						<Field.Root>
							<TextArea
								aria-label={input.draftLabel ?? "Draft"}
								className={styles.draftArea}
								disabled={pending}
								onValueChange={change}
								rows={compact ? 4 : 6}
								value={text}
							/>
						</Field.Root>
					</div>
				) : null}
				{failed ? <Text className={styles.error}>Could not send the answer. Try again.</Text> : null}
				{canAnswer ? (
					<ApprovalActionBar
						approveLabel={destructive ? "Delete" : "Approve"}
						declineLabel={destructive ? "Cancel" : "Decline"}
						destructive={destructive}
						onDecline={() => void decline()}
						pending={pending}
					/>
				) : null}
			</div>
		</Form>
	);
}
