import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { ApprovalForm } from "@estebanforge/pi-roam-approval-core/form";
import { ApprovalResultCard } from "@estebanforge/pi-roam-approval-core/result";
import { GitMeApproval } from "./contract.ts";
import { WRITE_TOOLS } from "./write-tools.ts";

export default defineFacet((_host, self) => {
	requestForm(self, GitMeApproval, ApprovalForm, { keepDraft: true });
	// Each approved write shows its success line and the commit / PR / comment URL as a clickable result card.
	for (const tool of WRITE_TOOLS) toolCard(self, tool, { result: ApprovalResultCard });
});
