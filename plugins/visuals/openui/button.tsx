// The library's button drawn by Pi's: a token says nothing of what makes Pi's button Pi's, so only the same part looks the
// same. `make.ts` puts it in the place of the library's own; what a press does stays the library's.
import { Button as PiButton } from "@earendil-works/elanor-react";
import { IconWrapper } from "@openuidev/react-components";
import type { ReactNode } from "react";

type Given = {
	readonly variant?: "solid" | "outline" | "soft" | "ghost" | undefined;
	readonly color?: "primary" | "danger" | "success" | undefined;
	readonly icon?: string | undefined;
	readonly block?: boolean | undefined;
	readonly disabled?: boolean | undefined;
	readonly onClick?: () => void;
	readonly children?: ReactNode;
};

const HIERARCHY = { solid: "primary", outline: "secondary", soft: "secondary", ghost: "tertiary" } as const;

export function Button({ variant = "solid", color, icon, block, disabled, onClick, children }: Given) {
	return (
		<PiButton
			// The library lays out a row of buttons by its own button's name.
			className="openui-intelligent-button"
			data-visuals-button={block ? "block" : ""}
			disabled={disabled}
			hierarchy={HIERARCHY[variant]}
			onClick={onClick}
			semantic={color === "danger" ? "negative" : "neutral"}
		>
			{icon ? <IconWrapper name={icon} size={16} /> : null}
			{children}
		</PiButton>
	);
}
