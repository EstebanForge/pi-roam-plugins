// The plugin's names on the page: the Observational Memory side entry's token.

import { plugin } from "@earendil-works/pi-roam/v1/web";
import type { MemorySection } from "./memory-route.ts";

const memoryWeb = plugin("estebanforge.observationalmemory");

/**
 * The Observational Memory Status pane, a side entry of `SessionParts`: shows coverage, pending token lag, errors,
 * reflections, and observations for the current conversation.
 */
export const MemoryPane = memoryWeb.sidePart<MemorySection>("pane");
