// The Artifacts pane's piece of the address (`~side/estebanforge.artifacts.pane/<artifact>`): the selected artifact's
// id, or none (the list alone), so a reload lands on it and Back returns to the artifact shown before.

import { checkValue } from "@earendil-works/pi-roam/v1";
import type { RouteShape } from "@earendil-works/pi-roam/v1/web";
import { ArtifactId } from "./contract.ts";

/** The pane's route shape: an artifact's id, or none for the list alone. */
export const artifactsRoute: RouteShape<ArtifactId | undefined> = {
	parse: (segments) => {
		const [id, ...rest] = segments;
		if (id === undefined) return { value: undefined, inner: [] };
		// A segment of the address: checked against the brand's schema before it is taken as an id.
		if (rest.length > 0 || checkValue(ArtifactId, id) !== undefined) return undefined;
		return { value: id as ArtifactId, inner: [] };
	},
	format: (id) => (id === undefined ? [] : [id]),
};
