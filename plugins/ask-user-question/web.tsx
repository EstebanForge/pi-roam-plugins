import { defineFacet } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { AskUserQuestion } from "./contract.ts";
import { QuestionnaireForm } from "./questionnaire-form.tsx";

export default defineFacet((_host, self) => {
	requestForm(self, AskUserQuestion, QuestionnaireForm, { keepDraft: true });
});
