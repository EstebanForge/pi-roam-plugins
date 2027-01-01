import { defineFacet, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { admitOwner, PageHeadScripts, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ArchiveBoard, ArchiveTranscript } from "./contract.ts";
import { isValidSessionId, readArchivedTranscript } from "./transcript-store.ts";

// The rail's built-in Archive fold stays in the DOM but folds its rows into the sidebar; this plugin replaces it
// with a link to the board, so the fold is hidden. Injected from the plugin (not the theme) so turning this plugin
// off brings the fold back.
const HIDE_BUILT_IN_ARCHIVE = `(() => {
	const css = ${JSON.stringify("[data-coding-rail] [data-coding-archive] { display: none; }")};
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})();`;

export default defineFacet((host, self) => {
	// Serving the kind is what registers it on the server, so its seed (one fixed thing in Pi) is made.
	thingServer(host, ArchiveBoard, { implement: () => ({}) });
	self.contribute(PageHeadScripts, { source: HIDE_BUILT_IN_ARCHIVE, when: "always" });
	host.serve(
		ArchiveTranscript,
		(_params, _principal, _admitted, remoteSelf) => {
			const runtime = remoteSelf.registry(ServerRuntime);
			return {
				read: async ({ session }, ctx) => {
					if (!isValidSessionId(session)) {
						return { kind: "unavailable", reason: "invalid-id" };
					}
					const archived = await runtime.value.host.root(async (server) => {
						const things = await server.get(Things, {});
						const [state] = await things.archivedOf({ workspaces: [session as WorkspaceId] }, server);
						return state?.archived === true;
					}, ctx);
					if (!archived) {
						return { kind: "unavailable", reason: "not-archived" };
					}
					return readArchivedTranscript(runtime.value.dataDir, session);
				},
			};
		},
		{ admit: admitOwner },
	);
});
