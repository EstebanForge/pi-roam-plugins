import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ApprovalForm } from "@estebanforge/pi-roam-approval-core/form";
import { ApprovalResultCard } from "@estebanforge/pi-roam-approval-core/result";
import { SlackApproval } from "./contract.ts";
import { RESULT_TOOLS } from "./write-tools.ts";

export default defineFacet((_host, self) => {
	requestForm(self, SlackApproval, ApprovalForm, { keepDraft: true });
	// Approved message writes show their success line and the message permalink as a clickable result card.
	for (const tool of RESULT_TOOLS) toolCard(self, tool, { result: ApprovalResultCard });
});
