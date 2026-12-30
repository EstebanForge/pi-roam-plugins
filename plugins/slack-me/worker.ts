import { defineApprovalWorkerFacet } from "@estebanforge/pi-roam-approval-core/plugin-worker";
import { approvalGate } from "./gate.ts";
import { slackPlugin } from "./plugin.ts";
import { GUIDANCE, slackTools } from "./tools.ts";

export default defineApprovalWorkerFacet({
	plugin: slackPlugin,
	section: "slack",
	guidance: GUIDANCE,
	tools: slackTools,
	gate: approvalGate,
});
