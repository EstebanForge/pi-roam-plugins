// Signing in where there is no address bar: Pi on a Home Screen begins signed out on an iPhone, as such an app shares
// nothing with Safari, and Pi's page then says to open a sign-in link, which nothing there can do. This gives that page
// a field to paste the link into. It runs in the page's head where nobody is signed in, before any plugin, and only in
// an app of its own window.
import { messages } from "./messages.ts";
import { CAME } from "./storage.ts";

const TEXTS = {
	label: messages("pasteHere"),
	go: messages("signIn"),
	wrong: messages("pasteWrong"),
};

export const SIGN_IN_HERE = `(() => {
	if (!(navigator.standalone === true || matchMedia("(display-mode: standalone)").matches)) return;
	const texts = ${JSON.stringify(TEXTS)};
	const put = () => {
		const page = document.querySelector(".pi-roam-signed-out");
		const words = page && [...page.querySelectorAll("h1")][0];
		if (!words || document.getElementById("notify-sign-in")) return Boolean(words);
		const form = document.createElement("form");
		form.id = "notify-sign-in";
		const field = document.createElement("input");
		const button = document.createElement("button");
		const wrong = document.createElement("p");
		Object.assign(field, { type: "text", inputMode: "url", autocomplete: "off", autocapitalize: "none", spellcheck: false, placeholder: texts.label });
		field.setAttribute("aria-label", texts.label);
		Object.assign(button, { type: "submit", textContent: texts.go });
		wrong.setAttribute("role", "alert");
		const line = "var(--semantic-dimension-border-width-default, 1px) solid var(--semantic-color-border-edge)";
		const both = { boxSizing: "border-box", inlineSize: "100%", minBlockSize: "48px", borderRadius: "var(--semantic-dimension-radius-small)", paddingInline: "14px", fontSize: "16px", fontFamily: "inherit" };
		Object.assign(form.style, { display: "flex", flexDirection: "column", gap: "10px", inlineSize: "min(100%, 400px)", marginBlockStart: "16px" });
		Object.assign(field.style, both, { border: line, background: "var(--semantic-color-background-fill-secondary)", color: "var(--semantic-color-text-primary)" });
		Object.assign(button.style, both, { border: "0", fontWeight: "500", background: "var(--semantic-color-background-fill-primary)", color: "var(--semantic-color-text-on-primary-fill)" });
		Object.assign(wrong.style, { margin: "0", minBlockSize: "20px", fontSize: "14px", color: "var(--semantic-color-text-secondary)" });
		form.append(field, button, wrong);
		form.addEventListener("submit", (event) => {
			event.preventDefault();
			const link = URL.canParse(field.value.trim()) ? new URL(field.value.trim()) : undefined;
			// Only a sign-in link of this very Pi.
			if (link?.origin !== location.origin || !/^\\/(_pi-roam|_p4)\\/(sign-in|invite)\\//.test(link.pathname)) {
				wrong.textContent = texts.wrong;
				return;
			}
			localStorage.setItem(${JSON.stringify(CAME)}, "1");
			location.assign(link.href);
		});
		words.parentElement.append(form);
		return true;
	};
	const wait = new MutationObserver(() => put() && wait.disconnect());
	wait.observe(document, { childList: true, subtree: true });
})();`;
