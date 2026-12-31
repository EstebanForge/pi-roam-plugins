// Makes what the plugin ships of OpenUI (`npm run openui`): the page's `library.js`, all of its Intelligent UI library in one
// file, and `prompt.ts`, what the agent is told about it. Shipped made, so installing the plugin installs none of OpenUI's
// packages; React stays the page's own.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { build, type Plugin } from "esbuild";
import { guide } from "../guide.ts";
import { ICONS } from "./icons.ts";
import { library } from "./own.ts";

const here = (name: string) => new URL(name, import.meta.url);

/** Pi's own parts are the page's, as its React is. */
const pageParts: Plugin = {
	name: "page-parts",
	setup: ({ onResolve }) => onResolve({ filter: /^@earendil-works\// }, ({ path }) => ({ path, external: true })),
};

/** The page's React for the packages that `require` it, which a module can't. */
const pageReact: Plugin = {
	name: "page-react",
	setup({ onResolve, onLoad }) {
		const react = /^react(-dom)?(\/.*)?$/;
		onResolve({ filter: react }, ({ path, kind }) =>
			kind === "require-call" ? { path, namespace: "page-react" } : { path, external: true },
		);
		onLoad({ filter: /.*/, namespace: "page-react" }, ({ path }) => {
			const from = JSON.stringify(path);
			// The JSX runtime has no default.
			const whole = path.includes("jsx") ? "" : ` export { default } from ${from};`;
			return { contents: `export * from ${from};${whole}` };
		});
	},
};

/** What of the library's own code is another here. Each is looked for, so a newer library that has it no more says so. */
const CHANGES: readonly (readonly [file: RegExp, from: string, to: string])[] = [
	// Its styles, which the page's rules refuse in a `<style>` (`sheet.ts`).
	[/react-components\/dist\/styles\/styleTag\.mjs$/, 'createElement("style")', 'createElement("visuals-style")'],
	[
		/library\/dist\/components\/ThemeProvider\/ThemeProvider\.mjs$/,
		'createElement("style")',
		'createElement("visuals-style")',
	],
	// A formula and a block of code are Pi's, whose KaTeX and code colors load at the first one on the page, not with the
	// library: their own is renamed out of use, and Pi's is added under their name below (`OURS`).
	[/components\/Math\/Math\.mjs$/, "function MathBlock(", "function TheirMathBlock("],
	[/intelligent-ui-library\/dist\/components\/Code\/Code\.mjs$/, "function Code(", "function TheirCode("],
	[/components\/Math\/Math\.mjs$/, 'import("katex/dist/katex.min.css")', "Promise.resolve()"],
	// The library's own formulas in Markdown, by the browser itself, without KaTeX's fonts, which the page's rules refuse.
	[/mathRenderer\.mjs$/, 'import "katex/dist/katex.min.css";', ""],
	[
		/mathRenderer\.mjs$/,
		"export { rehype_katex_default as default }",
		'export default (options) => rehype_katex_default({ ...options, output: "mathml" })',
	],
];
/** What is added to a file of the library: Pi's formula and code block, under the names of the library's. */
const OURS: readonly (readonly [file: RegExp, code: string])[] = [
	[
		/components\/Math\/Math\.mjs$/,
		`import { Formula } from "@earendil-works/elanor-markdown/react";
function MathBlock({ tex, inline }) {
	return jsx(Formula, { tex: unescapeControls(tex), layout: inline ? "inline" : "display" });
}`,
	],
	[
		/intelligent-ui-library\/dist\/components\/Code\/Code\.mjs$/,
		`import { CodeBlock } from "@earendil-works/elanor-markdown/react";
function Code({ code, language }) {
	return jsx(CodeBlock, { code: String(code ?? ""), language: language || null, open: false });
}`,
	],
];

/** What stands for a file of the library whole: plain code in its Markdown, and the icons of `icons.ts` alone. */
const INSTEAD: readonly (readonly [file: RegExp, code: () => string])[] = [
	// Prism with every language, 600 KB, for a renderer drawings don't use.
	[
		/CodeBlock\/PrismRenderer\.mjs$/,
		() =>
			'import { jsx } from "react/jsx-runtime";\nexport default ({ children }) => jsx("pre", { children: jsx("code", { children }) });',
	],
	[
		/icons\/lucide\/lucideDynamicImports\.mjs$/,
		() =>
			`${ICONS.map((name, at) => `import i${at} from "lucide-react/dist/esm/icons/${name}.js";`).join("\n")}
export default { ${ICONS.map((name, at) => `${JSON.stringify(name)}: () => Promise.resolve({ default: i${at} })`).join(", ")} };`,
	],
];

const changed = new Set<string>();
const changes: Plugin = {
	name: "changes",
	setup({ onLoad, onResolve }) {
		onLoad({ filter: /@openuidev\/.*\.mjs$/ }, ({ path }) => {
			const instead = INSTEAD.find(([file]) => file.test(path));
			if (instead !== undefined) {
				changed.add(`${instead[0]}`);
				return { contents: instead[1](), loader: "js", resolveDir: dirname(path) };
			}
			let contents = readFileSync(path, "utf8");
			for (const [file, from, to] of CHANGES)
				if (file.test(path) && contents.includes(from)) {
					contents = contents.replaceAll(from, to);
					changed.add(`${file} ${from}`);
				}
			for (const [file, code] of OURS)
				if (file.test(path)) {
					contents += `\n${code}\n`;
					changed.add(`${file}`);
				}
			return { contents, loader: "js" };
		});
		// The button is Pi's, but for a segment of a control, which is the library's own shaped anew.
		onResolve({ filter: /\/Button\/Button\.mjs$/ }, ({ importer }) => {
			if (!/library\/dist\/(lib\/Button|components\/Timer)\//.test(importer)) return undefined;
			changed.add("button");
			return { path: here("button.tsx").pathname };
		});
	},
};

const { metafile } = await build({
	entryPoints: { library: here("library.ts").pathname },
	outdir: here(".").pathname,
	bundle: true,
	metafile: true,
	minify: true,
	format: "esm",
	target: "es2023",
	jsx: "automatic",
	charset: "utf8",
	legalComments: "none",
	define: { "process.env.NODE_ENV": '"production"', "import.meta.env": '{"MODE":"production"}' },
	plugins: [pageParts, pageReact, changes],
	banner: { js: "/* OpenUI (MIT, Thesys Inc.) and what it uses, bundled by make.ts: see ../THIRD_PARTY.md. */" },
});
for (const name of [
	...CHANGES.map(([file, from]) => `${file} ${from}`),
	...[...OURS, ...INSTEAD].map(([file]) => `${file}`),
	"button",
])
	if (!changed.has(name)) throw new Error(`The library is another now: nothing to change at ${name}`);

// Whose code that is.
const packages = new Map<string, string>();
for (const input of Object.keys(metafile.inputs)) {
	const folder = /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(input)?.[0];
	if (folder === undefined || packages.has(folder)) continue;
	const { name, version, license = "see its repository" } = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"));
	packages.set(folder, `| ${name} | ${version} | ${typeof license === "string" ? license : license.type} |`);
}
writeFileSync(
	here("../THIRD_PARTY.md"),
	`# Third-party code\n\n\`openui/library.js\` holds [OpenUI](https://github.com/thesysdev/openui) (MIT, Copyright Thesys Inc.) and what it\nuses, bundled by \`openui/make.ts\`. \`openui/prompt.ts\` is made from OpenUI's own text.\n\n| Package | Version | License |\n| --- | --- | --- |\n${[...new Set(packages.values())].sort().join("\n")}\n`,
);

// The signatures alone, what is long and said often under a name of its own.
const { components, functions = {} } = library.toSpec();
const ALIGN = '"start" | "center" | "end" | "stretch"';
const parts = Object.values(components)
	.map(({ signature }) =>
		signature
			.replace(/\$binding<[^<>]*>/g, "$x")
			.replace(/ActionExpression/g, "Action")
			.replaceAll("(Circle | Ellipse | Rect | Line | Path | Polyline | Polygon | SvgText | G)[]", "Shape[]")
			.replaceAll("(Circle | Ellipse | Rect | Line | Path | Polyline | Polygon | SvgText)[]", "Shape[]")
			.replaceAll("(string | {value: string, label: string})[]", "Option[]")
			.replaceAll(ALIGN, "Align")
			.replaceAll("string | number | Node[]", "string | Node[]")
			.replaceAll("text: string | number", "text: string"),
	)
	.join("\n");
const calls = Object.values(functions)
	.map(({ signature }) => `@${signature.replace(/ → .*/, "")}`)
	.join("\n");
writeFileSync(
	here("prompt.ts"),
	`// Made by make.ts: never edited by hand.\nexport const PROMPT = ${JSON.stringify(guide(parts, calls))};\n`,
);
