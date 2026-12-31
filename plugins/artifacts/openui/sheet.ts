// The library writes its styles into `<style>` elements, which the page's rules (`style-src 'self'`) refuse. `make.ts` has
// it make this element instead: what is written in it is a style sheet of the page's for as long as it is there.
const NAME = "visuals-style";

class Sheet extends HTMLElement {
	readonly #sheet = new CSSStyleSheet();
	readonly #written = new MutationObserver(() => this.#take());

	connectedCallback(): void {
		this.#take();
		document.adoptedStyleSheets.push(this.#sheet);
		this.#written.observe(this, { characterData: true, childList: true, subtree: true });
	}

	disconnectedCallback(): void {
		this.#written.disconnect();
		document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== this.#sheet);
	}

	#take(): void {
		this.#sheet.replaceSync(this.textContent ?? "");
	}
}

if (customElements.get(NAME) === undefined) customElements.define(NAME, Sheet);
