// The drawings and pictures on every page: wherever a transcript shows the agent's answers.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import "./parts.module.css";
import { Drawings } from "./drawing.tsx";
import { messages } from "./messages.ts";
import { Shows } from "./shown.tsx";

export default defineFacet((_host, self) => {
	pageHold(self, Drawings);
	pageHold(self, Shows);
	self.contribute(Translations, messages.translations);
});
