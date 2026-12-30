import { defineApprovalWorkerFacet } from "@estebanforge/pi-roam-approval-core/plugin-worker";
import { approvalGate, shellCommitDenyHook } from "./gate.ts";
import { gitMePlugin } from "./plugin.ts";
import { GUIDANCE, gitMeTools } from "./tools.ts";

export default defineApprovalWorkerFacet({
	plugin: gitMePlugin,
	section: "git_me",
	guidance: GUIDANCE,
	tools: gitMeTools,
	gate: approvalGate,
	extraHooks: () => [shellCommitDenyHook()],
});
