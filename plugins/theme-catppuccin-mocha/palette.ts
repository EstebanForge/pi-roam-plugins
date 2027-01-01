export const MOCHA = {
	rosewater: "#f5e0dc",
	flamingo: "#f2cdcd",
	pink: "#f5c2e7",
	mauve: "#cba6f7",
	red: "#f38ba8",
	maroon: "#eba0ac",
	peach: "#fab387",
	yellow: "#f9e2af",
	green: "#a6e3a1",
	teal: "#94e2d5",
	sky: "#89dceb",
	sapphire: "#74c7ec",
	blue: "#89b4fa",
	lavender: "#b4befe",
	text: "#cdd6f4",
	subtext1: "#bac2de",
	subtext0: "#a6adc8",
	overlay2: "#9399b2",
	overlay1: "#7f849c",
	overlay0: "#6c7086",
	surface2: "#585b70",
	surface1: "#45475a",
	surface0: "#313244",
	base: "#1e1e2e",
	mantle: "#181825",
	crust: "#11111b",
} as const;

const DARK_DECLARATIONS = `
	--primitive-color-black: ${MOCHA.crust};
	--primitive-color-white: ${MOCHA.text};
	--primitive-color-graphite-25: ${MOCHA.text};
	--primitive-color-graphite-80: ${MOCHA.subtext1};
	--primitive-color-graphite-140: ${MOCHA.subtext0};
	--primitive-color-graphite-200: ${MOCHA.subtext1};
	--primitive-color-graphite-300: ${MOCHA.subtext0};
	--primitive-color-graphite-400: ${MOCHA.surface2};
	--primitive-color-graphite-520: ${MOCHA.overlay1};
	--primitive-color-graphite-560: ${MOCHA.overlay0};
	--primitive-color-graphite-600: ${MOCHA.surface2};
	--primitive-color-graphite-700: ${MOCHA.surface1};
	--primitive-color-graphite-740: ${MOCHA.surface1};
	--primitive-color-graphite-770: #383a4d;
	--primitive-color-graphite-800: ${MOCHA.surface0};
	--primitive-color-graphite-880: ${MOCHA.base};
	--primitive-color-graphite-900: ${MOCHA.mantle};
	--primitive-color-cerulian-blue: ${MOCHA.blue};
	--primitive-color-cerulian-blue-200: ${MOCHA.lavender};
	--primitive-color-cerulian-blue-300: ${MOCHA.blue};
	--primitive-color-cerulian-blue-400: ${MOCHA.sapphire};
	--primitive-color-cerulian-blue-420: #7ba4f0;
	--primitive-color-cerulian-blue-460: #7198e8;
	--primitive-color-cerulian-blue-500: ${MOCHA.blue};
	--primitive-color-cerulian-blue-520: ${MOCHA.lavender};
	--primitive-color-cerulian-blue-560: #9ec2fb;
	--primitive-color-cerulian-blue-600: ${MOCHA.blue};
	--primitive-color-cerulian-blue-740: #39466a;
	--primitive-color-cerulian-blue-770: #303b59;
	--primitive-color-cerulian-blue-800: #27304a;
	--primitive-color-coral-red: ${MOCHA.red};
	--primitive-color-coral-red-200: ${MOCHA.pink};
	--primitive-color-coral-red-300: ${MOCHA.red};
	--primitive-color-coral-red-400: ${MOCHA.maroon};
	--primitive-color-coral-red-520: #f6b0c4;
	--primitive-color-coral-red-560: #f49db6;
	--primitive-color-coral-red-600: ${MOCHA.red};
	--primitive-color-coral-red-740: #58374a;
	--primitive-color-coral-red-770: #4b3041;
	--primitive-color-coral-red-800: #3f2837;
	--primitive-color-turquoise-green-200: #b8ebb4;
	--primitive-color-turquoise-green-300: ${MOCHA.green};
	--primitive-color-turquoise-green-400: ${MOCHA.teal};
	--primitive-color-turquoise-green-520: #c2edc0;
	--primitive-color-turquoise-green-560: #b4e8b0;
	--primitive-color-turquoise-green-600: ${MOCHA.green};
	--primitive-color-turquoise-green-740: #374c41;
	--primitive-color-turquoise-green-770: #2f4138;
	--primitive-color-turquoise-green-800: #27362f;
	--primitive-color-cream-yellow: ${MOCHA.yellow};
	--primitive-color-cream-yellow-200: #fbe9c2;
	--primitive-color-cream-yellow-300: ${MOCHA.yellow};
	--primitive-color-cream-yellow-400: ${MOCHA.peach};
	--primitive-color-cream-yellow-520: #fcede0;
	--primitive-color-cream-yellow-560: #fae8bf;
	--primitive-color-cream-yellow-600: ${MOCHA.yellow};
	--primitive-color-cream-yellow-740: #54493c;
	--primitive-color-cream-yellow-770: #473e34;
	--primitive-color-cream-yellow-800: #3b332b;
	--primitive-color-amethyst-violet-300: ${MOCHA.mauve};
	--primitive-color-calamine-blue: ${MOCHA.sky};
	--primitive-color-calamine-blue-300: ${MOCHA.sky};
	--semantic-color-background-activity: rgb(205 214 244 / 0.05);
	--semantic-color-background-backdrop: rgb(17 17 27 / 0.35);
	--semantic-color-background-fill-ghost-active: rgb(137 180 250 / 0.16);
	--semantic-color-background-fill-ghost-hover: rgb(137 180 250 / 0.1);
	--semantic-color-background-fill-ghost-information-active: rgb(137 180 250 / 0.16);
	--semantic-color-background-fill-ghost-information-hover: rgb(137 180 250 / 0.1);
	--semantic-color-background-fill-ghost-negative-active: rgb(243 139 168 / 0.16);
	--semantic-color-background-fill-ghost-negative-hover: rgb(243 139 168 / 0.1);
	--semantic-color-background-fill-ghost-neutral-active: rgb(205 214 244 / 0.14);
	--semantic-color-background-fill-ghost-neutral-hover: rgb(205 214 244 / 0.08);
	--semantic-color-background-fill-ghost-positive-active: rgb(166 227 161 / 0.16);
	--semantic-color-background-fill-ghost-positive-hover: rgb(166 227 161 / 0.1);
	--semantic-color-background-fill-ghost-warning-active: rgb(249 226 175 / 0.16);
	--semantic-color-background-fill-ghost-warning-hover: rgb(249 226 175 / 0.1);
	--semantic-color-background-scrim: rgb(17 17 27 / 0.55);
	--semantic-color-background-scrim-hover: rgb(17 17 27 / 0.25);
	--semantic-color-border-edge: rgb(205 214 244 / 0.12);
	--semantic-color-focus-halo: rgb(137 180 250 / 0.5);
	--semantic-color-focus-halo-negative: rgb(243 139 168 / 0.5);
	--semantic-color-text-on-primary-fill: ${MOCHA.crust};
	--semantic-color-icon-on-selected-fill: ${MOCHA.crust};
`;

// Higher specificity than the light bridge in eforge-colors.module.css (:root:root), so sheet order
// does not decide which scheme's Eforge colors win.
export const EFORGE_DARK_DECLARATIONS = `
	--eforge-bg-app: ${MOCHA.base};
	--eforge-bg-element: ${MOCHA.mantle};
	--eforge-bg-panel: ${MOCHA.mantle};
	--eforge-composer-bg: ${MOCHA.base};
	--eforge-composer-shadow: 0 4px 12px rgb(0 0 0 / 0.28), 0 1px 2px rgb(0 0 0 / 0.2);
	--eforge-gray12: ${MOCHA.text};
	--eforge-gray11: ${MOCHA.subtext0};
	--eforge-gray9: ${MOCHA.overlay1};
	--eforge-gray8: ${MOCHA.overlay0};
	--eforge-gray7: ${MOCHA.surface2};
	--eforge-gray6: ${MOCHA.surface1};
	--eforge-gray3: ${MOCHA.surface0};
	--eforge-gray2: ${MOCHA.crust};
	--eforge-accent9: ${MOCHA.blue};
	--eforge-accent10: color-mix(in srgb, ${MOCHA.blue} 60%, ${MOCHA.lavender});
	--eforge-accent11: ${MOCHA.lavender};
	--eforge-accent12: ${MOCHA.text};
	--eforge-color-on-accent: ${MOCHA.crust};
	--eforge-border: rgb(205 214 244 / 0.07);
	--eforge-outline: rgb(205 214 244 / 0.14);
	--eforge-elevation-subtle: #0000001f 0px 1px 1px -0.5px, #0000001f 0px 3px 3px -1.5px;
	--eforge-shadow-subtle: #ffffff14 0px 0px 0px 1px, var(--eforge-elevation-subtle);
	--eforge-code-comment: ${MOCHA.overlay0};
	--eforge-code-punctuation: ${MOCHA.overlay1};
	--eforge-code-keyword: ${MOCHA.mauve};
	--eforge-code-function: ${MOCHA.blue};
	--eforge-code-variable: ${MOCHA.text};
	--eforge-code-string: ${MOCHA.green};
	--eforge-code-number: ${MOCHA.peach};
	--eforge-code-type: ${MOCHA.yellow};
`;

export const CATPPUCCIN_MOCHA_CSS = `@media (prefers-color-scheme: dark) {
	:root:not([data-color-scheme="light"]) {${DARK_DECLARATIONS}}
}

:root[data-color-scheme="dark"] {${DARK_DECLARATIONS}}
@media (prefers-color-scheme: dark) {
	:root:root:not([data-color-scheme="light"]) {${EFORGE_DARK_DECLARATIONS}}
}

:root:root[data-color-scheme="dark"] {${EFORGE_DARK_DECLARATIONS}}
`;
