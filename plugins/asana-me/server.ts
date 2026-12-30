import { defineApprovalServerFacet } from "@estebanforge/pi-roam-approval-core/plugin-server";
import { AsanaApproval } from "./contract.ts";

export default defineApprovalServerFacet(AsanaApproval);
