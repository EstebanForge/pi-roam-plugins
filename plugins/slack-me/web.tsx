import { defineApprovalWebFacet } from "@estebanforge/pi-roam-approval-core/plugin-web";
import { SlackApproval } from "./contract.ts";
import { RESULT_TOOLS } from "./write-tools.ts";

export default defineApprovalWebFacet({ request: SlackApproval, resultTools: RESULT_TOOLS });
