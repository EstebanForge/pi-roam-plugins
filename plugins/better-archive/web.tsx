import { SideNavigation } from "@earendil-works/elanor-react";
import { defineFacet, PI_WORKSPACE, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ArchiveIcon,
	thingPage,
	useLinks,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { type CodingRailSection, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { ArchiveBoard, ArchiveBoardView } from "./contract.ts";
import { ArchiveBoardViewImpl } from "./archive-app.tsx";
import { messages } from "./messages.ts";
import styles from "./archive.module.css";

const INFO = ["info"] as const;

/** The coding rail's Archive link: opens the seeded archive board inside Coding's main area. */
function ArchiveRailLink(_props: { readonly root: WorkspaceId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const pi = useWorkspace(PI_WORKSPACE, INFO);
	const piId = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const boards = useThings(PI_WORKSPACE, { kind: ArchiveBoard });
	const board = boards.kind === "ready" ? boards.rows[0] : undefined;
	const target =
		board === undefined || piId === undefined
			? undefined
			: ({ kind: "thing", workspace: piId, thing: board.thing } as const);
	const to = { kind: "app", app: CodingApp } as const;
	const href = target === undefined ? undefined : links.href(target, to);
	return (
		<SideNavigation.Root>
			<SideNavigation.List>
				<SideNavigation.Item>
					<SideNavigation.Link
						aria-disabled={href === undefined ? true : undefined}
						className={styles.railLink}
						data-archive-rail-link=""
						href={href}
						iconStart={<ArchiveIcon />}
						onClick={(event) => {
							if (target === undefined) {
								event.preventDefault();
								return;
							}
							if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
							event.preventDefault();
							links.open(target, to);
						}}
					>
						{t("railLink")}
					</SideNavigation.Link>
				</SideNavigation.Item>
			</SideNavigation.List>
		</SideNavigation.Root>
	);
}

const ARCHIVE_RAIL_SECTION: CodingRailSection = {
	slot: "body",
	part: "estebanforge.betterarchive.rail",
	order: 90,
	component: ArchiveRailLink,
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
