// The web side of an approval plugin: the approval card form for the plugin's request kind and the result card on
// every approved write's tool call.

import { defineFacet, type FacetSelf, type RequestType } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ApprovalForm } from "./form.tsx";
import { ApprovalResultCard } from "./result.tsx";
import type { ApprovalAnswer, ApprovalInput } from "./schema.ts";

/** The approval request kind a plugin shows. */
export type ApprovalRequest = RequestType<ApprovalInput, ApprovalAnswer>;

/** What a plugin supplies to the approval web facet. */
export interface ApprovalWebOptions {
	readonly request: ApprovalRequest;
	/** The write tools whose successful result shows the approval result card. */
	readonly resultTools: readonly string[];
}

/** Serves the approval form for `request` and the result card for `resultTools` on `self`. */
export function serveApprovalWeb(self: FacetSelf, options: ApprovalWebOptions): void {
	requestForm(self, options.request, ApprovalForm, { keepDraft: true });
	for (const tool of options.resultTools) toolCard(self, tool, { result: ApprovalResultCard });
}

/** The web facet of an approval plugin: the approval card form and the approved writes' result cards. */
export function defineApprovalWebFacet(options: ApprovalWebOptions) {
	return defineFacet((_host, self) => {
		serveApprovalWeb(self, options);
	});
}
