// The library answers are drawn with: OpenUI's Intelligent UI, without what Pi's page doesn't load (pictures and films from
// the web, scripts), and with three parts Pi knows more of than their look: a choice, which stands alone once it is made,
// next steps, which send their own words, and a session, which says itself how it is.
import { library as theirs } from "@openuidev/intelligent-ui-library";
import { type ComponentRenderProps, defineAction, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import { type ComponentType, createContext, createElement, use } from "react";
import { z } from "zod/v4";

type Props = Record<string, unknown>;

/** A call of one of the library's components, as its parser makes it. */
const part = (typeName: string, props: Props) => ({ type: "element", typeName, props, partial: false });
/** The parts there are so far: while an answer is written, the later ones are still missing. */
const written = (items: unknown): { readonly props: Props }[] =>
	Array.isArray(items) ? items.filter((one) => typeof one === "object" && one !== null) : [];

/** The words of the choice the person made in this drawing; none while they haven't, or choose again. */
export const Picked = createContext<string | undefined>(undefined);

const Choice = defineComponent({
	name: "Choice",
	props: z.object({
		name: z.string(),
		note: z.string(),
		values: z.array(z.string()),
		icon: z.string().optional(),
	}),
	description: "One option of Choices: its values in the order of the labels.",
	component: () => null,
});

const Choices = defineComponent({
	name: "Choices",
	props: z.object({ labels: z.array(z.string()), choices: z.array(Choice.ref), verb: z.string().optional() }),
	description:
		'Two to four options as cards, your pick first. Each has a button that says and sends the verb ("Use" when left out) and its name.',
	component: ({
		props,
		renderNode,
	}: ComponentRenderProps<{ labels: string[]; choices: unknown[]; verb?: string | undefined }>) => {
		const picked = use(Picked);
		const all = written(props.choices).map(({ props: choice }, at) => ({
			choice,
			first: at === 0,
			words: `${props.verb ?? "Use"} ${choice.name ?? ""}`.trim(),
		}));
		const made = all.filter(({ words }) => words === picked);
		const isMade = made.length > 0;
		// Once made, a choice stands alone.
		const cards = (isMade ? made : all).map(({ choice, first, words }) => {
			const icon = isMade ? "check" : choice.icon;
			const title = part("Title", { text: isMade ? words : (choice.name ?? ""), size: "md" });
			const values = Array.isArray(choice.values) ? choice.values : [];
			return part("Card", {
				children: [
					part("Col", {
						gap: 0.5,
						children: [
							icon
								? part("Row", { gap: 2, children: [part("Icon", { name: icon, size: "sm" }), title] })
								: title,
							part("Text", { text: choice.note ?? "", size: "sm", color: "muted" }),
						],
					}),
					part("Col", {
						gap: 1,
						children: values.map((value, row) =>
							part("Row", {
								gap: 3,
								justify: "between",
								children: [
									part("Caption", { text: props.labels?.[row] ?? "" }),
									part("Text", { text: String(value ?? ""), size: "sm" }),
								],
							}),
						),
					}),
					...(isMade ? [] : [part("Button", { label: words, variant: first ? "solid" : "outline", block: true })]),
				],
			});
		});
		return renderNode(part("Grid", { children: cards, columns: isMade ? 1 : cards.length, minChildWidth: 210 }));
	},
});

const Ask = defineComponent({
	name: "Ask",
	props: z.object({ labels: z.array(z.string()) }),
	description: "Next steps, each sending its own words as the person's message.",
	// Marked, so a page can tell a drawing's next steps from the rest of it.
	component: ({ props, renderNode }: ComponentRenderProps<{ labels: string[] }>) =>
		createElement(
			"div",
			{ "data-visuals-ask": "" },
			renderNode(
				part("Row", {
					gap: 2,
					wrap: true,
					children: (Array.isArray(props.labels) ? props.labels : []).map((label) =>
						part("Button", { label, variant: "outline" }),
					),
				}),
			),
		),
});

export type SessionCardProps = {
	readonly name: string;
	readonly place: string;
	readonly note?: string | undefined;
	/** Its answer is still being written. */
	readonly writing: boolean;
};

/** What draws a session's card: the page's own (`session-card.tsx`), which knows how the session is. */
export const SessionCards = createContext<ComponentType<SessionCardProps> | undefined>(undefined);

const SessionCard = defineComponent({
	name: "SessionCard",
	props: z.object({ name: z.string(), place: z.string(), note: z.string().optional() }),
	description: "A session as a card that opens it and says by itself how it is now.",
	component: ({ props }: ComponentRenderProps<{ name: string; place: string; note?: string | undefined }>) => {
		const Card = use(SessionCards);
		const writing = useIsStreaming();
		const { name, place, note } = props;
		return Card === undefined
			? null
			: createElement(Card, { name: name ?? "", place: place ?? "", note: note ?? undefined, writing });
	},
});

/** The step that copies a text, done by `drawing.tsx`. */
export const COPY = "CopyToClipboard";

export const library = theirs.extend({
	components: { remove: ["Image", "YouTube", "HtmlView"], add: [Choice, Choices, SessionCard, Ask] },
	actions: {
		add: [defineAction({ name: COPY, description: "Copies the text.", params: z.object({ text: z.string() }) })],
	},
});
