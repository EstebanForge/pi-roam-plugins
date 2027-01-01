import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PageHeadScripts } from "@earendil-works/pi-roam/v1/server";
import { CATPPUCCIN_MOCHA_HEAD_SCRIPT, DARK_THEME_COLOR, DEFAULT_DARK_THEME_COLOR } from "../head-script.ts";
import { CATPPUCCIN_MOCHA_CSS, MOCHA } from "../palette.ts";
import serverFacet from "../server.ts";

const REQUIRED_PRIMITIVES = [
	"--primitive-color-black",
	"--primitive-color-white",
	"--primitive-color-graphite-25",
	"--primitive-color-graphite-80",
	"--primitive-color-graphite-140",
	"--primitive-color-graphite-200",
	"--primitive-color-graphite-300",
	"--primitive-color-graphite-400",
	"--primitive-color-graphite-520",
	"--primitive-color-graphite-560",
	"--primitive-color-graphite-600",
	"--primitive-color-graphite-700",
	"--primitive-color-graphite-740",
	"--primitive-color-graphite-770",
	"--primitive-color-graphite-800",
	"--primitive-color-graphite-880",
	"--primitive-color-graphite-900",
	"--primitive-color-cerulian-blue",
	"--primitive-color-cerulian-blue-200",
	"--primitive-color-cerulian-blue-300",
	"--primitive-color-cerulian-blue-400",
	"--primitive-color-cerulian-blue-420",
	"--primitive-color-cerulian-blue-460",
	"--primitive-color-cerulian-blue-500",
	"--primitive-color-cerulian-blue-520",
	"--primitive-color-cerulian-blue-560",
	"--primitive-color-cerulian-blue-600",
	"--primitive-color-cerulian-blue-740",
	"--primitive-color-cerulian-blue-770",
	"--primitive-color-cerulian-blue-800",
	"--primitive-color-coral-red",
	"--primitive-color-coral-red-200",
	"--primitive-color-coral-red-300",
	"--primitive-color-coral-red-400",
	"--primitive-color-coral-red-520",
	"--primitive-color-coral-red-560",
	"--primitive-color-coral-red-600",
	"--primitive-color-coral-red-740",
	"--primitive-color-coral-red-770",
	"--primitive-color-coral-red-800",
	"--primitive-color-turquoise-green-200",
	"--primitive-color-turquoise-green-300",
	"--primitive-color-turquoise-green-400",
	"--primitive-color-turquoise-green-520",
	"--primitive-color-turquoise-green-560",
	"--primitive-color-turquoise-green-600",
	"--primitive-color-turquoise-green-740",
	"--primitive-color-turquoise-green-770",
	"--primitive-color-turquoise-green-800",
	"--primitive-color-cream-yellow",
	"--primitive-color-cream-yellow-200",
	"--primitive-color-cream-yellow-300",
	"--primitive-color-cream-yellow-400",
	"--primitive-color-cream-yellow-520",
	"--primitive-color-cream-yellow-560",
	"--primitive-color-cream-yellow-600",
	"--primitive-color-cream-yellow-740",
	"--primitive-color-cream-yellow-770",
	"--primitive-color-cream-yellow-800",
	"--primitive-color-amethyst-violet-300",
	"--primitive-color-calamine-blue",
	"--primitive-color-calamine-blue-300",
] as const;

const REQUIRED_RAW_DARK_SEMANTICS = [
	"--semantic-color-background-activity",
	"--semantic-color-background-backdrop",
	"--semantic-color-background-fill-ghost-active",
	"--semantic-color-background-fill-ghost-hover",
	"--semantic-color-background-fill-ghost-information-active",
	"--semantic-color-background-fill-ghost-information-hover",
	"--semantic-color-background-fill-ghost-negative-active",
	"--semantic-color-background-fill-ghost-negative-hover",
	"--semantic-color-background-fill-ghost-neutral-active",
	"--semantic-color-background-fill-ghost-neutral-hover",
	"--semantic-color-background-fill-ghost-positive-active",
	"--semantic-color-background-fill-ghost-positive-hover",
	"--semantic-color-background-fill-ghost-warning-active",
	"--semantic-color-background-fill-ghost-warning-hover",
	"--semantic-color-background-scrim",
	"--semantic-color-background-scrim-hover",
	"--semantic-color-border-edge",
	"--semantic-color-focus-halo",
	"--semantic-color-focus-halo-negative",
	"--semantic-color-text-on-primary-fill",
	"--semantic-color-icon-on-selected-fill",
] as const;

function makeHeadDomMock() {
	const adoptedStyleSheets: Array<{ cssText: string }> = [];
	const metas = [
		{ name: "theme-color", content: "#fcfcfc" },
		{ name: "theme-color", content: DEFAULT_DARK_THEME_COLOR },
	];
	let observerCallback: (() => void) | undefined;

	const head = {
		querySelectorAll(selector: string) {
			return selector === 'meta[name="theme-color"]' ? metas : [];
		},
	};
	const document = {
		adoptedStyleSheets,
		head,
	};
	class MockCSSStyleSheet {
		cssText = "";
		replaceSync(text: string) {
			this.cssText = text;
		}
	}
	class MockMutationObserver {
		constructor(callback: () => void) {
			observerCallback = callback;
		}
		observe() {}
	}
	return {
		document,
		metas,
		adoptedStyleSheets,
		MockCSSStyleSheet,
		MockMutationObserver,
		triggerHeadMutation() {
			observerCallback?.();
		},
	};
}

describe("catppuccin-mocha palette", () => {
	it("covers every dark-mode primitive and raw semantic token", () => {
		for (const token of REQUIRED_PRIMITIVES) {
			assert.match(CATPPUCCIN_MOCHA_CSS, new RegExp(`${token}:`), `missing ${token}`);
		}
		for (const token of REQUIRED_RAW_DARK_SEMANTICS) {
			assert.match(CATPPUCCIN_MOCHA_CSS, new RegExp(`${token}:`), `missing ${token}`);
		}
	});

	it("scopes overrides strictly to dark mode so light mode is untouched", () => {
		assert.match(CATPPUCCIN_MOCHA_CSS, /@media \(prefers-color-scheme: dark\)/);
		assert.match(CATPPUCCIN_MOCHA_CSS, /:root:not\(\[data-color-scheme="light"\]\)/);
		assert.match(CATPPUCCIN_MOCHA_CSS, /:root\[data-color-scheme="dark"\]/);
		assert.doesNotMatch(CATPPUCCIN_MOCHA_CSS, /^:root\s*\{/m);
		assert.equal(MOCHA.base, "#1e1e2e");
		assert.equal(DARK_THEME_COLOR, MOCHA.base);
	});
});

describe("catppuccin-mocha head script", () => {
	it("parses cleanly and avoids inline <style> tags blocked by CSP", () => {
		assert.doesNotThrow(() => new Function(CATPPUCCIN_MOCHA_HEAD_SCRIPT));
		assert.doesNotMatch(CATPPUCCIN_MOCHA_HEAD_SCRIPT, /createElement\(["']style["']\)/);
		assert.match(CATPPUCCIN_MOCHA_HEAD_SCRIPT, /adoptedStyleSheets/);
	});

	it("applies the stylesheet and updates only dark theme-color tags", () => {
		const dom = makeHeadDomMock();
		const run = new Function("document", "CSSStyleSheet", "MutationObserver", CATPPUCCIN_MOCHA_HEAD_SCRIPT);
		run(dom.document, dom.MockCSSStyleSheet, dom.MockMutationObserver);

		assert.equal(dom.document.adoptedStyleSheets.length, 1);
		assert.equal(dom.document.adoptedStyleSheets[0]?.cssText, CATPPUCCIN_MOCHA_CSS);
		assert.equal(dom.metas[0]?.content, "#fcfcfc");
		assert.equal(dom.metas[1]?.content, DARK_THEME_COLOR);

		// Simulate chrome rewriting the dark theme-color tag later.
		dom.metas[1].content = DEFAULT_DARK_THEME_COLOR;
		dom.triggerHeadMutation();
		assert.equal(dom.metas[1]?.content, DARK_THEME_COLOR);
	});
});

describe("eforge palette bridge", () => {
	it("defines Eforge's color names from Mocha in dark mode", () => {
		for (const token of [
			"--eforge-bg-app",
			"--eforge-bg-element",
			"--eforge-bg-panel",
			"--eforge-gray12",
			"--eforge-gray11",
			"--eforge-gray9",
			"--eforge-gray8",
			"--eforge-gray7",
			"--eforge-gray6",
			"--eforge-gray3",
			"--eforge-gray2",
			"--eforge-accent9",
			"--eforge-accent10",
			"--eforge-accent11",
			"--eforge-accent12",
			"--eforge-color-on-accent",
			"--eforge-border",
			"--eforge-outline",
			"--eforge-code-keyword",
		]) {
			assert.match(CATPPUCCIN_MOCHA_CSS, new RegExp(`${token}:`), `missing ${token}`);
		}
		assert.match(CATPPUCCIN_MOCHA_CSS, new RegExp(`--eforge-bg-app: ${MOCHA.base}`));
		assert.match(CATPPUCCIN_MOCHA_CSS, new RegExp(`--eforge-accent9: ${MOCHA.blue}`));
	});

	it("beats the light bridge whatever order the stylesheets load in", () => {
		// eforge-colors.module.css sets the light values on :root:root; the dark bridge needs more.
		assert.match(CATPPUCCIN_MOCHA_CSS, /:root:root\[data-color-scheme="dark"\]/);
		assert.match(CATPPUCCIN_MOCHA_CSS, /:root:root:not\(\[data-color-scheme="light"\]\)/);
	});
});

describe("catppuccin-mocha server facet", () => {
	it("contributes PageHeadScripts with when='always'", () => {
		const contributions: Array<{ registry: unknown; value: unknown }> = [];
		const self = {
			contribute(registry: unknown, value: unknown) {
				contributions.push({ registry, value });
			},
		};
		serverFacet.setup({} as never, self as never);
		assert.equal(contributions.length, 1);
		assert.equal(contributions[0]?.registry, PageHeadScripts);
		assert.deepEqual(contributions[0]?.value, {
			source: CATPPUCCIN_MOCHA_HEAD_SCRIPT,
			when: "always",
		});
	});
});
