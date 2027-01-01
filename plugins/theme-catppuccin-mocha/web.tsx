// Eforge's shapes and icons over Catppuccin's palette, keeping Pi Roam's default
// typography. The colors come from the head script (server facet) and from
// eforge-colors.module.css; the Eforge stylesheets here carry no palette of their own.
import { contribute, defineFacet, untilAborted } from "@earendil-works/pi-roam/v1";
import { masks } from "./icons.ts";
import { catppuccinMochaPlugin } from "./plugin.ts";
import "./eforge-colors.module.css";
import "./eforge.module.css";
import "./controls.module.css";
import "./shell.module.css";
import "./tabs.module.css";
import "./icons.module.css";
import "./details.module.css";
import "./surfaces.module.css";

// The icon rules in icons.module.css key off these custom properties, which hold
// the SVG masks as data URLs. One install for the whole document.
function installIcons() {
	const root = document.documentElement.style;
	for (const [icon, url] of Object.entries(masks)) root.setProperty(`--tk-eforge-${icon}`, `url("${url}")`);
	document.documentElement.dataset.tkEforgeIcons = "";
	return () => {
		delete document.documentElement.dataset.tkEforgeIcons;
		for (const icon of Object.keys(masks)) root.removeProperty(`--tk-eforge-${icon}`);
	};
}

export default defineFacet((host) => {
	contribute(host, catppuccinMochaPlugin.id("glyphs"), (self) => {
		self.onLive(async (ctx) => {
			const remove = installIcons();
			try {
				await untilAborted(ctx);
			} finally {
				remove();
			}
		});
	});
});
