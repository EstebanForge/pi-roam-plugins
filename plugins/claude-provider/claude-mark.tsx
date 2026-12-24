import type { SVGProps } from "react";

/** The Claude mark shown beside the provider in Settings. */
export function ClaudeMark(props: SVGProps<SVGSVGElement>) {
	return (
		<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" {...props}>
			<path
				fill="currentColor"
				d="M12 2.5 14 9l6.5 2-6.5 2-2 6.5-2-6.5L3.5 11 10 9l2-6.5Zm7.5 11.5.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"
			/>
		</svg>
	);
}
