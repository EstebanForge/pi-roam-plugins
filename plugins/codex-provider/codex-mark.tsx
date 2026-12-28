import type { SVGProps } from "react";

/** The Codex mark shown beside the provider in Settings. */
export function CodexMark(props: SVGProps<SVGSVGElement>) {
	return (
		<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" {...props}>
			<path
				fill="currentColor"
				d="M9.4 7.2 4.6 12l4.8 4.8 1.4-1.4L7.4 12l3.4-3.4-1.4-1.4Zm5.2 0-1.4 1.4L16.6 12l-3.4 3.4 1.4 1.4L19.4 12l-4.8-4.8ZM13.3 5.4l-3.6 13.2 2 .6 3.6-13.2-2-.6Z"
			/>
		</svg>
	);
}
