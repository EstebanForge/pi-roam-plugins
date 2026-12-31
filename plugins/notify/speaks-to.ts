// What other plugins tell this one: sessions whose agent speaks to a person by itself. An answer there that nobody asked
// for (a reminder that came due) is told to that person as one they wait for; a bare "✓" is not.
import type { PersonId, SessionId } from "@earendil-works/pi-roam/v1";
import { notifyPlugin } from "./plugin.ts";

export type SpeaksTo = readonly { readonly session: SessionId; readonly person: PersonId }[];
export const SpeaksTo = notifyPlugin.registry<SpeaksTo, SpeaksTo>("speaks-to", { version: 1 });
