// The plugin's names on the page: the Artifacts side entry's token.

import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { ArtifactId } from "./contract.ts";

const artifactsWeb = plugin("estebanforge.artifacts");

/**
 * The Artifacts pane, a side entry of `SessionParts`: the session's declared artifacts, list and viewer. Its piece is
 * the selected artifact's id, or none (the list alone).
 */
export const ArtifactsPane = artifactsWeb.sidePart<ArtifactId | undefined>("pane");
