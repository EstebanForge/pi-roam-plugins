import { defineFacet } from "@earendil-works/pi-roam/v1";
import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
import { thingPage, TitleIcon } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { SessionAutoNameSettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { sessionAutoNamePlugin } from "./plugin.ts";
import { SETTINGS_READ, SettingsMake, SettingsSettings } from "./settings-form.tsx";

/** `/name` in the composer's `/` list: a pick inserts `/name ` as plain text. */
function NameSource({ query, report }: TextSourceProps) {
	useEffect(() => {
		const score = rankLabel(query, "name");
		const items = score > 0 ? [{ key: "name", label: "/name", hint: "Rename this session", score, insert: "/name " }] : [];
		report({ query, items, done: true });
	}, [query, report]);
	return null;
}

export default defineFacet((_host, self) => {
	composerPart(self, {
		slot: "suggestions",
		part: sessionAutoNamePlugin.id("name-command"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("commandsTitle"), source: NameSource },
	});
	thingPage(self, SessionAutoNameSettingsKind, {
		title: messages.message("title"),
		icon: TitleIcon,
		views: [],
		configuration: true,
		make: { component: SettingsMake },
		settings: { component: SettingsSettings, read: SETTINGS_READ },
	});
});
