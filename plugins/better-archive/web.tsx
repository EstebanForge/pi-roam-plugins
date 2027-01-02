import { SideNavigation } from "@earendil-works/elanor-react";
import { defineFacet, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ArchiveIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import {
	type CodingRailSection,
	CodingRailSections,
	type RailModel,
	RailRowView,
} from "@earendil-works/pi-roam/v1/web/coding";
import { useEffect } from "react";
import { ArchiveBoard, ArchiveBoardView } from "./contract.ts";
import { ArchiveBoardViewImpl } from "./archive-app.tsx";
import { messages } from "./messages.ts";

/**
 * The coding rail's Archive row: the seeded board thing's own rail row (its icon, name, link and ⋯ menu: Rename,
 * Open settings), drawn at the foot of the rail. The coding rail lists a thing with views at the top of its level's
 * rows; that row is hidden here so the Archive appears once, where the built-in Archive fold was.
 */
function ArchiveRailRow({ root, model }: { readonly root: WorkspaceId; readonly model: RailModel }) {
	const listed = model.source.useThings(root);
	const grouping = model.source.useGrouping();
	const things = model.things(root, model.rootPath, listed, grouping);
	const row = things.kind === "ready" ? things.content.find((one) => one.thingKind === ArchiveBoard.name) : undefined;
	const thing = row?.thing;
	// A constructed stylesheet, as the built-in fold's hiding (`server.ts`) is: the page's CSP refuses an inline <style>.
	useEffect(() => {
		if (thing === undefined) return;
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(`[data-coding-places] [data-coding-item="${thing}"] { display: none; }`);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet);
		};
	}, [thing]);
	if (row === undefined) return null;
	return (
		<SideNavigation.Root>
			<SideNavigation.List>
				<SideNavigation.Item data-archive-rail-row={row.thing}>
					<RailRowView model={model} row={row} />
				</SideNavigation.Item>
			</SideNavigation.List>
		</SideNavigation.Root>
	);
}

const ARCHIVE_RAIL_SECTION: CodingRailSection = {
	slot: "body",
	part: "estebanforge.betterarchive.rail",
	order: 90,
	component: ArchiveRailRow,
};

export default defineFacet((_host, self) => {
	thingPage(self, ArchiveBoard, {
		title: messages.message("app"),
		icon: ArchiveIcon,
		views: [
			{
				id: ArchiveBoardView,
				title: messages.message("app"),
				area: "main",
				component: ArchiveBoardViewImpl,
			},
		],
	});
	self.contribute(CodingRailSections, [ARCHIVE_RAIL_SECTION]);
	self.contribute(Translations, messages.translations);
});
