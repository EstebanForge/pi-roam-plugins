import { defineApprovalWorkerFacet } from "@estebanforge/pi-roam-approval-core/plugin-worker";
import { approvalGate } from "./gate.ts";
import { asanaPlugin } from "./plugin.ts";
import { GUIDANCE, asanaTools } from "./tools.ts";

export default defineApprovalWorkerFacet({
	plugin: asanaPlugin,
	section: "asana",
	guidance: GUIDANCE,
	tools: asanaTools,
	gate: approvalGate,
});
