// The approval request's input and answer shapes, shared by every plugin that gates a write on a person's approval.

import { type Static, bool, obj, opt, str } from "@earendil-works/pi-roam/v1";

/** The most the approval card's summary can hold. */
export const MAX_SUMMARY_CHARS = 20_000;

/** What a person is asked about a write: its title, the details and, when the tool has one, an editable draft. */
export const ApprovalInput = obj({
	tool: str({ max: 100 }),
	title: str({ max: 400 }),
	summary: str({ max: MAX_SUMMARY_CHARS }),
	draft: opt(str({ max: MAX_SUMMARY_CHARS })),
	draftLabel: opt(str({ max: 100 })),
	field: opt(str({ max: 100 })),
});

/** The person's answer: allow, and the edited draft text when they changed it. */
export const ApprovalAnswer = obj({ allow: bool(), text: opt(str({ max: MAX_SUMMARY_CHARS })) });

export type ApprovalInput = Static<typeof ApprovalInput>;
export type ApprovalAnswer = Static<typeof ApprovalAnswer>;

/** The same schemas under their request-definition names. */
export const ApprovalInputSchema = ApprovalInput;
export const ApprovalAnswerSchema = ApprovalAnswer;
