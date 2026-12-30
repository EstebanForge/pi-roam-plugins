import { defineApprovalWebFacet } from "@estebanforge/pi-roam-approval-core/plugin-web";
import { AsanaApproval } from "./contract.ts";
import { RESULT_TOOLS } from "./write-tools.ts";

export default defineApprovalWebFacet({ request: AsanaApproval, resultTools: RESULT_TOOLS });
