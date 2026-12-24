import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { ApprovalForm } from "./approval-form.tsx";
import { AsanaApproval } from "./contract.ts";

export default defineFacet((_host, self) => {
	requestForm(self, AsanaApproval, ApprovalForm, { keepDraft: true });
});
