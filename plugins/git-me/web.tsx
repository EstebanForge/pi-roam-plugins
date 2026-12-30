import { defineApprovalWebFacet } from "@estebanforge/pi-roam-approval-core/plugin-web";
import { GitMeApproval } from "./contract.ts";
import { WRITE_TOOLS } from "./write-tools.ts";

export default defineApprovalWebFacet({ request: GitMeApproval, resultTools: WRITE_TOOLS });
