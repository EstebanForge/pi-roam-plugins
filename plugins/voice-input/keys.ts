// The Gemini keys' opaque Secrets tokens, by the settings thing they belong to. Never the key itself.

import {
	type FacetHost,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	str,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { voiceInputPlugin } from "./plugin.ts";

/** The Gemini keys' opaque Secrets tokens, by the settings thing they belong to. Never the key itself. */
const KeysDoc = voiceInputPlugin.document("keys", {
	version: 1,
	schema: obj({ tokens: map(str()) }),
	initial: () => ({ tokens: {} }),
	persist: true,
	checkpointWhen: () => true,
});

/** Server-only reads and writes of the keys' tokens (no caller checks: the kind's ticks decide who writes). */
export const Keys = voiceInputPlugin.local("keys", {
	version: 1,
	params: {},
	members: {
		token: method(obj({ thing: ThingId }), str()),
		set: method(obj({ thing: ThingId, token: str() })),
	},
});

/** Serves `Keys` on `host`: the settings thing's stored Secrets tokens. */
export function serveKeys(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Keys, (_params, self) => {
		const doc = self.document(KeysDoc);
		return {
			token: async ({ thing }) => doc.value.tokens[thing] ?? "",
			set: async ({ thing, token }, ctx) => {
				await self.tx(async (tx) => {
					const draft = await tx.draft(doc);
					if (token === "") delete draft.tokens[thing];
					else draft.tokens[thing] = token;
					return null;
				}, ctx);
				return null;
			},
		};
	});
}
