// The message box as a tap leaves it, for a finger that wrote a reply into it: focused, its caret at the end, and above
// the on-screen keyboard.

/** How far above the keyboard the box stands. */
const GAP = 8;

/**
 * Focuses the message box beside `near`, during a touch's end (iOS raises its keyboard for no other focus). Not by the
 * composer's own `focus`: it asks the browser not to scroll, also when the box has the focus already, and on an iPhone
 * that scroll is what brings the box above the keyboard.
 */
export function focusAboveKeyboard(near: Element): void {
	const dock = near.closest<HTMLElement>("[data-main-foot]");
	const text = dock?.querySelector<HTMLElement>("[data-message]");
	if (!dock || !text) return;
	keepAbove(dock, text);
	text.focus();
	getSelection()?.selectAllChildren(text);
	getSelection()?.collapseToEnd();
}

/** The boxes kept above the keyboard now: a second reply written into one starts nothing anew. */
const kept = new WeakSet<HTMLElement>();

/**
 * While `text` has the focus, lifts `dock` by what the keyboard still covers of its box: nothing where the browser
 * brought the box up itself.
 */
function keepAbove(dock: HTMLElement, text: HTMLElement): void {
	const viewport = window.visualViewport;
	const box = text.closest("[data-composer-field]");
	if (!viewport || !box || kept.has(text)) return;
	kept.add(text);
	let lifted = 0;
	const lift = () => {
		// Taken off the page with the focus in it: no blur says so.
		if (!text.isConnected) return stop();
		const covered = box.getBoundingClientRect().bottom + GAP - (viewport.offsetTop + viewport.height);
		// The box moves by as much as the dock is lifted, so the lift it needs doesn't depend on the one it has.
		const needed = Math.max(0, Math.round(lifted + covered));
		if (needed === lifted) return;
		lifted = needed;
		dock.style.marginBlockEnd = `${needed}px`;
	};
	// The composer hides its footer once the keyboard is up, and the box grows with its text: both move the box.
	const sizes = new ResizeObserver(lift);
	const stop = () => {
		sizes.disconnect();
		viewport.removeEventListener("resize", lift);
		viewport.removeEventListener("scroll", lift);
		text.removeEventListener("blur", stop);
		dock.style.marginBlockEnd = "";
		kept.delete(text);
	};
	sizes.observe(dock, { box: "border-box" });
	viewport.addEventListener("resize", lift);
	viewport.addEventListener("scroll", lift);
	text.addEventListener("blur", stop);
}
