// OpenUI's look taken from the page's own tokens (Elanor's), so a drawing has the colours, type, corners and edges of
// whatever theme Pi wears; what no token says is in `parts.module.css`.
import type { ThemeProviderProps } from "@openuidev/intelligent-ui-library";

const color = (name: string) => `var(--semantic-color-${name})`;
const type = (name: string) => `var(--semantic-typography-${name})`;
const ink = (part: number) => `color-mix(in srgb, ${color("text-primary")} ${part}%, transparent)`;
const SANS = "var(--semantic-typography-ui-primary-font-family)";

/** A control's corner, and that of a surface controls lie on, rounder by as much whatever the theme's is. */
const CORNER = "var(--semantic-dimension-radius-small)";
const SURFACE = `calc(${CORNER} * 1.75)`;

/** Type a step below Pi's second: a time, a count, a chart's axis. */
const SMALL = `400 var(--primitive-dimension-font-size-200)/1.35 ${SANS}`;
/** Pi's second type for the words, which are lighter than a label's. */
const SECOND = `400 var(--semantic-typography-ui-secondary-font-size)/var(--semantic-typography-ui-secondary-line-height) ${SANS}`;
const SECOND_NAMED = `var(--semantic-font-weight-ui-selected) var(--semantic-typography-ui-secondary-font-size)/var(--semantic-typography-ui-secondary-line-height) ${SANS}`;

const THEME: NonNullable<ThemeProviderProps["lightTheme"]> = {
	background: color("background-canvas"),
	foreground: color("background-canvas"),
	popoverBackground: color("background-surface"),
	sunkLight: "transparent",
	sunk: color("background-fill-secondary"),
	sunkDeep: color("background-fill-secondary-active"),
	elevatedLight: ink(4),
	elevated: color("background-fill-secondary"),
	elevatedStrong: ink(14),
	// A field's ground.
	highlightSubtle: color("background-fill-secondary"),
	highlight: color("background-fill-ghost-neutral-hover"),
	highlightStrong: color("background-fill-ghost-neutral-active"),
	invertedBackground: color("background-fill-inverse"),
	infoBackground: color("background-fill-secondary-information"),
	successBackground: color("background-fill-secondary-positive"),
	alertBackground: color("background-fill-secondary-warning"),
	dangerBackground: color("background-fill-secondary-negative"),
	textNeutralPrimary: color("text-primary"),
	textNeutralSecondary: color("text-secondary"),
	textNeutralTertiary: ink(40),
	textNeutralLink: color("text-link"),
	textAccentPrimary: color("text-on-primary-fill"),
	textInfoPrimary: color("text-on-secondary-fill-information"),
	textSuccessPrimary: color("text-on-secondary-fill-positive"),
	textAlertPrimary: color("text-on-secondary-fill-warning"),
	textDangerPrimary: color("text-on-secondary-fill-negative"),
	// What is on, as Pi's switch and tick are: its one main button is Pi's own (`openui/button.tsx`).
	interactiveAccentDefault: color("background-fill-selected"),
	interactiveAccentHover: color("background-fill-selected-hover"),
	interactiveAccentPressed: color("background-fill-selected-active"),
	borderDefault: color("border-secondary"),
	borderInteractive: color("border-edge"),
	borderInteractiveEmphasis: color("border-primary"),
	borderInteractiveSelected: color("border-information"),
	borderAccent: color("focus-halo"),
	borderDangerEmphasis: color("focus-ring-negative"),
	borderDanger: "transparent",

	radius2xs: "2px",
	radiusXs: CORNER,
	radiusS: CORNER,
	radiusM: CORNER,
	radiusL: CORNER,
	radiusXl: SURFACE,
	radius2xl: SURFACE,
	radius3xl: SURFACE,
	radius4xl: SURFACE,
	spaceL: "16px",
	shadowS: "none",
	shadowM: "none",
	shadowL: "var(--semantic-shadow-popup)",
	shadowXl: "var(--semantic-shadow-popup)",
	shadow2xl: "var(--semantic-shadow-popup)",
	shadow3xl: "var(--semantic-shadow-popup)",

	fontBody: SANS,
	fontHeading: SANS,
	fontLabel: SANS,
	fontNumbers: SANS,
	fontCode: "var(--primitive-font-family-mono)",
	// OpenUI's own font takes its weights so; Pi's take them as weights.
	fontVariationRegular: "normal",
	fontVariationMedium: "normal",
	textBodyXs: SMALL,
	textBodySm: SECOND,
	textBodySmHeavy: SECOND_NAMED,
	textBodyDefault: type("ui-primary"),
	textBodyDefaultHeavy: type("ui-label"),
	textLabelXs: SMALL,
	textLabelSm: SECOND,
	textLabelSmHeavy: SECOND_NAMED,
	textLabelDefault: type("ui-primary"),
	textLabelDefaultHeavy: type("ui-label"),
	textNumbersXs: SMALL,
	textNumbersSm: SECOND,
	textNumbersSmHeavy: SECOND_NAMED,
	textNumbersDefault: type("ui-primary"),
	textNumbersDefaultHeavy: type("ui-label"),
	textHeadingXs: type("ui-label"),
	textHeadingSm: type("heading-app-6"),
	textHeadingMd: type("heading-app-5"),
	textHeadingLg: type("heading-app-4"),
	textHeadingXl: type("heading-app-3"),
	textCodeSm: "400 var(--primitive-dimension-font-size-200)/1.5 var(--primitive-font-family-mono)",
	textCodeDefault: type("code-primary"),

	// The library's own, beside its parts'.
	intelligentMono: "var(--primitive-font-family-mono)",
	intelligentInfo: color("text-on-secondary-fill-information"),
	intelligentInfoSoft: color("background-fill-secondary-information"),
	intelligentBorder: color("border-secondary"),
	intelligentFocus: color("focus-ring"),
	intelligentRadiusSm: CORNER,
	intelligentRadiusMd: CORNER,
	intelligentRadiusLg: CORNER,
	intelligentRadiusXl: SURFACE,
	intelligentFieldGap: "16px",
	intelligentActionGap: "16px",
};

/** A chart's colours: Pi's blue first, and others that stand apart from it. */
const charts = (colors: readonly string[]) => ({
	...THEME,
	...Object.fromEntries(colors.map((one, at) => [`intelligentChart${at + 1}`, one])),
});
export const LIGHT = charts(["#3a7bf0", "#27ad82", "#8a6bf0", "#f2b33d", "#f0705c", "#26a9d6"]);
export const DARK = charts(["#6b9dff", "#4fd0a5", "#a68dff", "#ffc857", "#ff8571", "#58c8ee"]);
