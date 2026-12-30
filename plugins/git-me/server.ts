import { defineApprovalServerFacet } from "@estebanforge/pi-roam-approval-core/plugin-server";
import { GitMeApproval } from "./contract.ts";

export default defineApprovalServerFacet(GitMeApproval);
