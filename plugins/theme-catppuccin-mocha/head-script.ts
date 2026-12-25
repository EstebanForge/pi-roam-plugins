import { CATPPUCCIN_MOCHA_CSS, MOCHA } from "./palette.ts";

export const DEFAULT_DARK_THEME_COLOR = "#1b1b1b";
export const DARK_THEME_COLOR = MOCHA.base;

// Uses adoptedStyleSheets because Pi Roam's CSP (`style-src 'self'`) blocks inline `<style>` tags.
// Adopted stylesheets also apply after linked `/tokens.css` regardless of head order, preventing flash.
export const CATPPUCCIN_MOCHA_HEAD_SCRIPT = `(() => {
	const css = ${JSON.stringify(CATPPUCCIN_MOCHA_CSS)};
	const sheet = new CSSStyleSheet();
	sheet.replaceSync(css);
	document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

	const defaultDark = ${JSON.stringify(DEFAULT_DARK_THEME_COLOR)};
	const mochaDark = ${JSON.stringify(DARK_THEME_COLOR)};
	const syncThemeColor = () => {
		for (const meta of document.head.querySelectorAll('meta[name="theme-color"]')) {
			if (meta.content.toLowerCase() === defaultDark) meta.content = mochaDark;
		}
	};
	syncThemeColor();
	new MutationObserver(syncThemeColor).observe(document.head, {
		childList: true,
		attributes: true,
		subtree: true,
		attributeFilter: ["content"],
	});
})();`;
