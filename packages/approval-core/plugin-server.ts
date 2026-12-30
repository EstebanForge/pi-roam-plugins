// The server side of an approval plugin: it serves the plugin's approval request kind.

import { defineFacet, type FacetSelf, type RequestType } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import type { ApprovalAnswer, ApprovalInput } from "./schema.ts";

/** The approval request kind a plugin serves. */
export type ApprovalRequest = RequestType<ApprovalInput, ApprovalAnswer>;

/** Serves `request` on `self`: the plugin's approval request kind. */
export function serveApprovalRequests(self: FacetSelf, request: ApprovalRequest): void {
	serveRequestTypes(self, [request]);
}

/** The server facet of an approval plugin: it serves the plugin's approval request kind. */
export function defineApprovalServerFacet(request: ApprovalRequest) {
	return defineFacet((_host, self) => {
		serveApprovalRequests(self, request);
	});
}
