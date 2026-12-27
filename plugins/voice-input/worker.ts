// Voice input on a session's worker: each person's voice mode of a conversation (`VoiceMode`, for whoever may send to
// the session's agent) and the prompt section it turns on (short spoken answers). A person's switch lives with their
// page's hold of it (closing the page, losing Send or the linger after it ends it). Kept in memory on purpose: a page
// that comes back sets it again.

import { defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { admitBySessionAccess, defineExtension, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { VoiceMode } from "./contract.ts";
import { voiceInputPlugin } from "./plugin.ts";

/** What the section asks of the agent while voice mode is on (English: prompts are never translated). */
export const VOICE_PROMPT = [
	"The person is talking to you by voice: their messages are transcribed speech (expect recognition errors; read them",
	"charitably). Reply in short, plain sentences: no Markdown tables, headings, lists, code blocks, URLs or long file",
	"paths; say what matters and offer details on request.",
].join(" ");

/** Whose voice mode is on, per conversation of this worker (by its id as text). */
const voices = new Map<string, Set<string>>();

/** Sets `person`'s voice mode in `conversation`. */
export function setVoice(conversation: string, person: string, on: boolean): void {
	const people = voices.get(conversation) ?? new Set<string>();
	if (on) people.add(person);
	else people.delete(person);
	if (people.size > 0) voices.set(conversation, people);
	else voices.delete(conversation);
}

/** The section of `conversation`: on while anyone's voice mode is on there. */
export function voiceSection(conversation: string): string | undefined {
	return voices.has(conversation) ? VOICE_PROMPT : undefined;
}

/** The always-installed extension giving every conversation the `voice-input` section. */
export const voiceExtension = defineExtension({
	name: voiceInputPlugin.id("voice"),
	sections: [section("voice-input", ({ conversationId }) => voiceSection(String(conversationId)))],
});

export default defineFacet((host, self) => {
	self.contribute(HarnessPlugins, [voiceExtension]);
	host.serve(
		VoiceMode,
		({ conversation }, principal, _admitted, self) => {
			// One object per person (and grant): their switch, which ends with it.
			const person = principalKey(principal);
			const key = String(conversation);
			const on = self.writable(false);
			self.open(
				async () => person,
				() => setVoice(key, person, false),
			);
			return {
				on: () => self.derive([on], ([value]) => value),
				set: async ({ on: next }) => {
					setVoice(key, person, next);
					on.set(next);
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(VoiceMode) },
	);
});

/** Who a switch is: the person, or the server and the session's worker (tests, server code). */
function principalKey(principal: PiRoamPrincipal): string {
	switch (principal.kind) {
		case "person":
			return `person:${principal.person}`;
		case "worker":
			return `worker:${principal.session}`;
		default:
			return principal.kind;
	}
}
