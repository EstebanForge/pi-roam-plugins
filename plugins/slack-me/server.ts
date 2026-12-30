import { defineApprovalServerFacet } from "@estebanforge/pi-roam-approval-core/plugin-server";
import { SlackApproval } from "./contract.ts";

export default defineApprovalServerFacet(SlackApproval);
