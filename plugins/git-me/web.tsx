import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { GitMeApproval } from "./contract.ts";

export default defineFacet((_host, self) => {
	requestForm(self, GitMeApproval);
});
