export function AntigravityMark({ size = 16 }: { size?: number }) {
	return (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth={2}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M12 3L4 19h16L12 3z" />
			<path d="M12 10l-3 6h6l-3-6z" />
		</svg>
	);
}
