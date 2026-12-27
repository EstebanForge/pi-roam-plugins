import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { ApprovalForm } from "@estebanforge/pi-roam-approval-core/form";
import { SlackApproval } from "./contract.ts";

export default defineFacet((_host, self) => {
	requestForm(self, SlackApproval, ApprovalForm, { keepDraft: true });
});
