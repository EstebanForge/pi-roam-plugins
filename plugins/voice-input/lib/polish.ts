// One transcript cleanup call to the configured Gemini model (pi-couch ADR-0019): text-only egress, temperature 0 and
// thinkingLevel MINIMAL (the floor on 3.x models: thinkingBudget 0 is rejected by gemini-3.5-flash-lite and no OFF
// level exists).

export const POLISH_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** One small call inside a ~20 s budget, as pi-couch's enhancer client allows. */
export const POLISH_TIMEOUT_MS = 20_000;

export async function polishText(args: {
	readonly text: string;
	readonly model: string;
	readonly apiKey: string;
	readonly prompt: string;
	readonly base?: string;
	readonly signal?: AbortSignal;
}): Promise<string> {
	const base = args.base ?? POLISH_BASE;
	const payload = {
		systemInstruction: { parts: [{ text: args.prompt }] },
		contents: [{ role: "user", parts: [{ text: args.text }] }],
		generationConfig: { temperature: 0, thinkingConfig: { thinkingLevel: "MINIMAL" } },
	};
	const timeout = AbortSignal.timeout(POLISH_TIMEOUT_MS);
	const res = await fetch(`${base}/models/${encodeURIComponent(args.model)}:generateContent`, {
		method: "POST",
		headers: { "Content-Type": "application/json", "x-goog-api-key": args.apiKey },
		body: JSON.stringify(payload),
		signal: args.signal === undefined ? timeout : AbortSignal.any([timeout, args.signal]),
	});
	if (!res.ok) throw new Error(`gemini status ${res.status}`);
	const out = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
	const parts = out.candidates?.[0]?.content?.parts ?? [];
	const text = parts.map((part) => part.text ?? "").join("");
	if (text.trim() === "") throw new Error("gemini returned empty text");
	return text.trim();
}
