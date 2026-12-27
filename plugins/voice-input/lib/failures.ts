// Why dictation failed: a message key and its values, said in the person's language by the page.

export type DictateFailure =
	| { readonly key: "micUnavailable"; readonly detail: string }
	| { readonly key: "micUnsupported" }
	| { readonly key: "noAudio" }
	| { readonly key: "audioFailed" }
	| { readonly key: "serverUnreachable" }
	| { readonly key: "serverError"; readonly status: number }
	| { readonly key: "badResponse" }
	| { readonly key: "noSpeech" }
	| { readonly key: "speechFailed"; readonly detail: string }
	| { readonly key: "speechSilent" }
	| { readonly key: "speechStart" };
