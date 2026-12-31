// What a drawn block says and what comes back from it. Pure, so tests read it without a page.

/** How a drawing starts. One from before this library, `root = Card(`, shows as code. */
const START = "root = Col(";

/** What a code block of an answer is: a drawing, perhaps one once more of it is written, or code. */
export function kindOf(code: string, writing: boolean): "drawing" | "maybe" | "code" {
	const text = code.trimStart();
	if (text.startsWith(START)) return "drawing";
	return writing && START.startsWith(text) ? "maybe" : "code";
}

/** A field of a form, with the name the person sees over it and what is in it. */
export type Field = readonly [name: string, value: unknown];

/** The person's message for a press: the button's words, then each field of its form that has a value. */
export function saidBy(message: string, form: readonly Field[]): string {
	const lines = form.flatMap(([name, value]) => {
		const said = wordsOf(value);
		return said === "" ? [] : [`- ${name}: ${said}`];
	});
	return lines.length === 0 ? message : `${message}\n\n${lines.join("\n")}`;
}

type Part = { readonly typeName: string; readonly statementId?: string; readonly props: Record<string, unknown> };
const isPart = (one: unknown): one is Part => typeof one === "object" && one !== null && "typeName" in one;

/** Every part in `tree`, itself too, as it is written. */
function* partsIn(tree: unknown): Generator<Part> {
	if (typeof tree !== "object" || tree === null) return;
	if (isPart(tree)) yield tree;
	for (const one of Object.values(isPart(tree) ? tree.props : tree)) yield* partsIn(one);
}

/** What holds each input's value. */
const INPUTS: Record<string, string> = {
	Checkbox: "checked",
	DatePicker: "value",
	Input: "value",
	RadioGroup: "value",
	SegmentedControl: "value",
	Select: "value",
	Slider: "value",
	TextArea: "value",
};

/**
 * What form `name` in the parsed drawing `root` says with the drawing's `state`: each of its inputs under its label. The
 * library itself tells values by the names they have in the source.
 */
export function fieldsOf(root: unknown, name: string, state: Record<string, unknown>): readonly Field[] {
	const forms = [...partsIn(root)].filter(({ typeName }) => typeName === "Form");
	const form = forms.find(({ statementId, props }) => name === statementId || name === props.children) ?? forms[0];
	const own = state[name];
	const inForm: Record<string, unknown> = typeof own === "object" && own !== null ? { ...own } : {};
	return [...partsIn(form)].flatMap(({ typeName, statementId, props }): Field[] => {
		const holds = INPUTS[typeName];
		if (holds === undefined) return [];
		const given = props[holds];
		const live = typeof given === "object" && given !== null && "n" in given ? String(given.n) : undefined;
		const label = typeof props.label === "string" && props.label !== "" ? props.label : undefined;
		const key = [statementId, label].find((one) => one !== undefined && one in inForm);
		const stored = live !== undefined ? state[live] : key !== undefined ? inForm[key] : given;
		// OpenUI keeps a field's value beside its component's name.
		const value = typeof stored === "object" && stored !== null && "value" in stored ? stored.value : stored;
		const option = Array.isArray(props.options) ? props.options.find((one) => one?.value === value) : undefined;
		return [[label ?? wordsIn(live ?? statementId ?? typeName), option?.label ?? value]];
	});
}

/** The name of a value in the source as words: `$howOften` is "How often". */
function wordsIn(name: string): string {
	const words = name
		.replace(/^\$/, "")
		.replace(/_/g, " ")
		.replace(/([a-z])([A-Z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`);
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Every text in the code of a drawing. */
function textsIn(code: string): Set<string> {
	const texts = new Set<string>();
	for (const [quoted] of code.matchAll(/"(?:[^"\\\n]|\\.)*"/g)) {
		try {
			texts.add(JSON.parse(quoted));
		} catch {
			// Not whole, or no JSON string: nothing that is drawn.
		}
	}
	return texts;
}

/** The choice drawn from `code` that message `text` makes ("Use SQLite"), in the words of its button. */
export function choiceIn(code: string, text: string): string | undefined {
	if (!code.includes("Choices(")) return undefined;
	const said = text.trim();
	const verbs = [...textsIn(code), "Use"];
	for (const [call] of code.matchAll(/\bChoice\(\s*"(?:[^"\\\n]|\\.)*"/g))
		for (const name of textsIn(call)) {
			// Someone else's message has their name before its words.
			const words = verbs.map((verb) => `${verb} ${name}`).filter((one) => said.endsWith(one));
			if (words.length > 0) return words.sort((a, b) => b.length - a.length)[0];
		}
	return undefined;
}

/** What a sent form said: the button's words, and each field with its value. */
export type Reply = { readonly said: string; readonly fields: readonly (readonly [name: string, value: string])[] };

/**
 * The reply message `text` is to the form drawn from `code`; `undefined` where it isn't one. Read from the conversation,
 * so a form is known to be sent after a reload and on every device: its first line is a button's words and the lines
 * after it name its fields, as `saidBy` wrote them.
 */
export function replyIn(code: string, text: string): Reply | undefined {
	if (!code.includes("Form(")) return undefined;
	const [first = "", ...rest] = text.trim().split("\n");
	const words = textsIn(code);
	// Someone else's message has their name before its words.
	const said = [...words].filter((one) => one !== "" && first.endsWith(one)).sort((a, b) => b.length - a.length)[0];
	if (said === undefined) return undefined;
	const live = [...code.matchAll(/\$\w+/g)].map(([name]) => wordsIn(name));
	const names = [...words, ...live].sort((a, b) => b.length - a.length);
	const fields: [string, string][] = [];
	for (const line of rest) {
		const name = names.find((one) => one !== "" && line.startsWith(`- ${one}: `));
		const last = fields.at(-1);
		if (name !== undefined) fields.push([name, line.slice(name.length + 4)]);
		// A longer text goes on in lines of its own.
		else if (last !== undefined) last[1] += `\n${line}`;
	}
	// With nothing filled in, only a button's own words tell; other parts' presses are no answer to the form.
	const isButton = [`Button(${JSON.stringify(said)}`, `@ToAssistant(${JSON.stringify(said)}`].some((call) =>
		code.includes(call),
	);
	return fields.length > 0 || isButton ? { said, fields } : undefined;
}

function wordsOf(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "boolean") return value ? "yes" : "no";
	if (Array.isArray(value)) return value.map(wordsOf).filter(Boolean).join(", ");
	return typeof value === "object" ? JSON.stringify(value) : String(value).trim();
}

/** What of Pi an address names, `pi:<place>` or `pi:<place>/<thing>`: a session, or a note, a document, a board. */
export function inPi(url: unknown): { readonly workspace: string; readonly thing: string | undefined } | undefined {
	const [, workspace, thing] = (typeof url === "string" && /^pi:([\w-]+)(?:\/([\w-]+))?$/.exec(url)) || [];
	return workspace === undefined ? undefined : { workspace, thing };
}

/** The web address a drawing may open. */
export function webAddress(url: unknown): string | undefined {
	if (typeof url !== "string" || !URL.canParse(url)) return undefined;
	return /^https?:$/.test(new URL(url).protocol) ? url : undefined;
}
