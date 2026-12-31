// Maui theme, styling only. Colors, typography, icon masks and control styles from
// https://github.com/tanishqkancharla/pi-roam-maui (MIT, see LICENSE-Maui), with
// the upstream DOM-patching behavior layer left out.
import { contribute, defineFacet, untilAborted } from "@earendil-works/pi-roam/v1";
import { fonts } from "./fonts.ts";
import { masks } from "./icons.ts";
import { themeMauiPlugin } from "./plugin.ts";
import "./maui.module.css";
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
	for (const [icon, url] of Object.entries(masks)) root.setProperty(`--tk-maui-${icon}`, `url("${url}")`);
	document.documentElement.dataset.tkMauiIcons = "";
	return () => {
		delete document.documentElement.dataset.tkMauiIcons;
		for (const icon of Object.keys(masks)) root.removeProperty(`--tk-maui-${icon}`);
	};
}

export default defineFacet((host) => {
	contribute(host, themeMauiPlugin.id("glyphs"), (self) => {
		self.onLive(async (ctx) => {
			const remove = installIcons();
			try {
				await untilAborted(ctx);
			} finally {
				remove();
			}
		});
	});
	contribute(host, themeMauiPlugin.id("fonts"), (self) => {
		self.onLive(async (ctx) => {
			const faces = Object.entries(fonts).map(
				([style, data]) =>
					new FontFace(
						"Commit Mono",
						Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
						{
							style,
							weight: "400",
						},
					),
			);
			try {
				await Promise.all(faces.map((face) => face.load()));
				ctx.abortSignal?.throwIfAborted();
				for (const face of faces) document.fonts.add(face);
				await untilAborted(ctx);
			} finally {
				for (const face of faces) document.fonts.delete(face);
			}
		});
	});
});
