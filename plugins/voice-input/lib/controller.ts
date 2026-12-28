// One dictation controller per composer, outside React: the controls-slot button and the below-slot status chip share
// it, keyed by where the composer writes, so a subagent's composer or a session switch never crosses recordings. The
// status chip owns the lifetime (it never goes into a phone's More menu): when the last part leaves, a session stops
// and the controller is forgotten.
//
// Voice mode streams: one microphone session stays open while the person speaks, a local VAD cuts each utterance at a
// pause, every utterance is transcribed and inserted as it finishes, and the probe keeps the setup state current so a
// broken speech server shows before anything is pressed.

import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import type { PolishWhen } from "../contract.ts";
import { POLISH_PATH, PROBE_PATH, TRANSCRIBE_PATH, workspaceRoute } from "../own.ts";
import { authHeaders } from "./auth.ts";
import type { DictateFailure } from "./failures.ts";
import { voiceLog } from "./log.ts";
import { startSession, type VoiceSession } from "./session.ts";
import { type Speech, speechSupported, startSpeech } from "./speech.ts";

/** Which engine this browser gets: the Pi's speech server when one is set up, else Web Speech, else none. */
export type DictateMode = "unknown" | "server" | "speech" | "none";

/** How the speech server stands: ready, on its way, or why not (shown before anything is pressed). */
export type SetupState = {
	readonly state:
		| "unknown"
		| "ready"
		| "starting"
		| "loading"
		| "nomodel"
		| "unreachable"
		| "misconfigured"
		| "failed"
		| "speech";
	readonly problem: string;
};

export type DictateSnapshot = {
	/** Voice mode is on: the microphone is open and utterances commit as they finish. */
	readonly listening: boolean;
	/** What the last utterance is doing now, if anything. */
	readonly busy: "transcribing" | "polishing" | undefined;
	readonly level: number;
	readonly mode: DictateMode;
	readonly setup: SetupState;
	readonly failure: DictateFailure | undefined;
	/** The person's preference: clean up transcripts with the model. */
	readonly polish: boolean;
	/** The server has a polish key (Secrets or the environment). */
	readonly keyReady: boolean;
	/** The person's choice: polish after each phrase, or once at the end. */
	readonly polishWhen: PolishWhen;
	/** In "end" mode: phrases kept raw until stop (inserted polished then). */
	readonly heard: number;
	/** A short-lived note after a polish pass: it worked, or it failed and the raw text was used. */
	readonly flash: "improved" | "polishFailed" | undefined;
};

export type DictateBinding = {
	readonly insert: (text: string) => void;
	readonly focus: () => void;
	readonly polish: boolean;
	readonly polishWhen: PolishWhen;
	readonly pauseMs: number;
};

const IDLE: Omit<DictateSnapshot, "mode" | "setup" | "polish" | "keyReady" | "polishWhen" | "heard" | "flash"> = {
	listening: false,
	busy: undefined,
	level: 0,
	failure: undefined,
};

/** How long a polish flash stays up. */
const FLASH_MS = 2_500;

/** The polish pass's budget (pi-couch ADR-0019: one call, no retries, ~20s). */
const POLISH_TIMEOUT_MS = 20_000;

/** The probe's budget: the server asks the sidecar's /healthz (up to 800 ms) plus a lookup and the phone's RTT. */
const PROBE_TIMEOUT_MS = 5_000;

/** Batch Parakeet on CPU can transcribe slower than realtime near the clip ceiling. */
const TRANSCRIBE_TIMEOUT_MS = 900_000;

/** How often the setup is asked again while it is not ready. */
const POLL_MS = 5_000;

/** A composer's key: the workspace, and inside a session its session and conversation. */
export function whereKey(where: MentionWhere): string {
	return JSON.stringify([where.workspace, where.session ?? "", where.conversation ?? ""]);
}

export class DictateController {
	#snapshot: DictateSnapshot = {
		...IDLE,
		mode: "unknown",
		setup: { state: "unknown", problem: "" },
		polish: false,
		keyReady: false,
		polishWhen: "end",
		heard: 0,
		flash: undefined,
	};
	readonly #listeners = new Set<() => void>();
	#retained = 0;
	#binding: DictateBinding | undefined;
	#session: VoiceSession | undefined;
	#speech: Speech | undefined;
	// Bumped whenever the current listening attempt is forgotten: stale callbacks check it.
	#generation = 0;
	#probing: Promise<void> | undefined;
	#poll: ReturnType<typeof setInterval> | undefined;
	// A start under way (the probe or the mic permission prompt): a second tap cancels it instead of starting another.
	#starting = false;
	// Clips transcribe strictly in utterance order; one queue per controller.
	#transcripts: Promise<void> = Promise.resolve();
	#pending = 0;
	// Clips of generations at or below this were discarded (Cancel or a failure): they never insert.
	#discardThrough = 0;
	// In "end" mode: the raw transcripts of this listening session, joined and polished once when it stops.
	#raw: string[] = [];
	#flashTimer: ReturnType<typeof setTimeout> | undefined;
	readonly #onEmpty: () => void;
	readonly #workspace: string;
	readonly #startSession: typeof startSession;

	constructor(onEmpty: () => void, workspace: string, start: typeof startSession = startSession) {
		this.#onEmpty = onEmpty;
		this.#workspace = workspace;
		this.#startSession = start;
	}

	readonly subscribe = (listener: () => void): (() => void) => {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	};

	readonly getSnapshot = (): DictateSnapshot => this.#snapshot;

	#set(next: Partial<DictateSnapshot>): void {
		this.#snapshot = { ...this.#snapshot, ...next };
		for (const listener of this.#listeners) listener();
	}

	/** A part mounted: the first one probes the engine, and keeps asking while the setup is not ready. */
	retain(): void {
		this.#retained += 1;
		if (this.#retained === 1) {
			void this.#probe();
			this.#poll = setInterval(() => {
				if (this.#snapshot.mode === "none") return;
				if (this.#snapshot.setup.state === "ready" && this.#snapshot.keyReady) return;
				void this.#probe();
			}, POLL_MS);
		}
	}

	/** A part unmounted: the last one stops what runs and forgets the controller. */
	release(): void {
		this.#retained -= 1;
		if (this.#retained > 0) return;
		this.#retained = 0;
		if (this.#poll !== undefined) clearInterval(this.#poll);
		this.#poll = undefined;
		this.#abandon();
		this.#onEmpty();
	}

	/** A mounted part's insert, focus and preferences. */
	bind(binding: DictateBinding): void {
		this.#binding = binding;
		if (binding.polish !== this.#snapshot.polish) this.#set({ polish: binding.polish });
		if (binding.polishWhen !== this.#snapshot.polishWhen) this.#set({ polishWhen: binding.polishWhen });
	}

	/** Asks the server where speech runs and whether it is ready now. */
	refresh(): void {
		void this.#probe();
	}

	toggle(): void {
		if (this.#snapshot.listening) this.#stop();
		else if (this.#starting) {
			// A second tap while the probe or the mic prompt is out: forget that start.
			this.#starting = false;
			this.#generation += 1;
			this.#set({ listening: false, level: 0 });
		} else void this.#start();
	}

	/** Drops the listening attempt and its utterance without transcribing them. */
	cancel(): void {
		this.#abandon();
	}

	/** Forgets a failure (its Dismiss). */
	dismiss(): void {
		if (this.#snapshot.failure === undefined) return;
		this.#set({ failure: undefined });
	}

	#abandon(): void {
		this.#starting = false;
		this.#generation += 1;
		this.#discardThrough = this.#generation;
		const session = this.#session;
		this.#session = undefined;
		session?.cancel();
		const speech = this.#speech;
		this.#speech = undefined;
		speech?.stop();
		this.#raw = [];
		this.#clearFlash();
		this.#set({ ...IDLE, heard: 0, flash: undefined });
	}

	#flash(kind: "improved" | "polishFailed"): void {
		if (this.#flashTimer !== undefined) clearTimeout(this.#flashTimer);
		this.#set({ flash: kind });
		this.#flashTimer = setTimeout(() => {
			this.#flashTimer = undefined;
			if (this.#snapshot.flash === kind) this.#set({ flash: undefined });
		}, FLASH_MS);
	}

	#clearFlash(): void {
		if (this.#flashTimer !== undefined) clearTimeout(this.#flashTimer);
		this.#flashTimer = undefined;
	}

	async #start(): Promise<void> {
		this.#starting = true;
		try {
			if (this.#snapshot.mode === "unknown") await this.#probe();
			const mode = this.#snapshot.mode;
			if (mode === "none") {
				this.#set({ failure: { key: "micUnsupported" } });
				return;
			}
			const generation = ++this.#generation;
			this.#raw = [];
			this.#clearFlash();
			this.#set({ failure: undefined, busy: undefined, level: 0, heard: 0, flash: undefined });
			if (mode === "speech") {
				const speech = startSpeech({
					onFinal: (text) => {
						if (generation === this.#generation) this.#insert(text);
					},
					onEnd: () => {
						if (generation === this.#generation) this.#set({ listening: false, level: 0 });
					},
					onError: (failure) => this.#fail(generation, failure),
				});
				if (speech === null) return; // the engine already reported its failure
				this.#speech = speech;
				this.#set({ listening: true });
				return;
			}
			if (this.#snapshot.setup.state !== "ready") await this.#probe();
			if (generation !== this.#generation) return;
			if (this.#snapshot.setup.state !== "ready") {
				// The status line says why: nothing to record into.
				this.#set({ failure: { key: "serverUnreachable" } });
				return;
			}
			const session = await this.#startSession({
				pauseMs: this.#binding?.pauseMs ?? 800,
				onClip: (wav) => {
					this.#enqueue(generation, wav);
				},
				onLevel: (rms) => {
					if (generation === this.#generation) this.#set({ level: rms });
				},
				onError: (failure) => this.#fail(generation, failure),
				onEnd: () => {
					if (generation !== this.#generation) return;
					this.#set({ listening: false, level: 0 });
					if (this.#pending === 0) void this.#flushEnd();
				},
			});
			if (session === null) return; // the engine already reported its failure
			if (generation !== this.#generation) {
				session.cancel();
				return;
			}
			this.#session = session;
			this.#set({ listening: true });
		} finally {
			this.#starting = false;
		}
	}

	/** Queues one utterance's transcription: clips run strictly in utterance order. */
	#enqueue(generation: number, wav: Blob): void {
		if (generation <= this.#discardThrough) return;
		this.#pending += 1;
		if (this.#snapshot.busy === undefined) this.#set({ busy: "transcribing" });
		this.#transcripts = this.#transcripts
			.then(() => this.#transcribe(generation, wav))
			.catch(() => {})
			.finally(() => {
				this.#pending -= 1;
				if (this.#pending === 0) {
					this.#set({ busy: undefined });
					if (!this.#snapshot.listening) void this.#flushEnd();
				} else if (this.#snapshot.busy === "polishing") this.#set({ busy: "transcribing" });
			});
	}

	#stop(): void {
		const session = this.#session;
		this.#session = undefined;
		if (session !== undefined) {
			session.stop(); // its onEnd sets listening false once the last utterance is handed over
			this.#set({ listening: false, level: 0 });
			if (this.#pending === 0) void this.#flushEnd();
			return;
		}
		const speech = this.#speech;
		this.#speech = undefined;
		if (speech !== undefined) {
			speech.stop();
			this.#set({ listening: false, level: 0 });
			return;
		}
		// Still starting (the permission prompt): forget this attempt.
		this.#generation += 1;
		this.#set({ listening: false, level: 0 });
	}

	/** One finished utterance: transcribe it, polish it (fail-open) and insert the text. */
	async #transcribe(generation: number, wav: Blob): Promise<void> {
		if (generation <= this.#discardThrough) return;
		this.#set({ busy: "transcribing" });
		let res: Response;
		try {
			res = await fetch(workspaceRoute(TRANSCRIBE_PATH, this.#workspace), {
				method: "POST",
				headers: { "Content-Type": "audio/wav", ...authHeaders() },
				body: wav,
				signal: AbortSignal.timeout(TRANSCRIBE_TIMEOUT_MS),
			});
		} catch (error) {
			voiceLog(`transcribe: fetch failed: ${error instanceof Error ? error.message : String(error)}`);
			this.#fail(generation, { key: "serverUnreachable" });
			return;
		}
		if (!res.ok) {
			const detail = await res.text().catch(() => "");
			voiceLog(`transcribe: HTTP ${res.status} ${detail.slice(0, 200)}`);
			this.#fail(generation, { key: "serverError", status: res.status });
			return;
		}
		const out = (await res.json().catch(() => null)) as { text?: unknown } | null;
		if (out === null || typeof out.text !== "string") {
			voiceLog("transcribe: bad JSON");
			this.#fail(generation, { key: "badResponse" });
			return;
		}
		const raw = out.text.trim();
		if (raw === "") {
			voiceLog(`transcribe: ${wav.size} bytes, no speech`);
			return;
		}
		// "At the end": keep the raw phrase; the whole text is polished once when the person stops.
		if (this.#snapshot.polish && this.#snapshot.keyReady && this.#snapshot.polishWhen === "end") {
			this.#raw.push(raw);
			this.#set({ heard: this.#raw.length });
			voiceLog(`transcribe: ${raw.length} chars kept for the end`);
			return;
		}
		let text = raw;
		if (this.#snapshot.polish && this.#snapshot.keyReady) {
			this.#set({ busy: "polishing" });
			const polished = await this.#polish(raw);
			if (generation <= this.#discardThrough) return;
			if (polished !== undefined) {
				text = polished;
				this.#flash("improved");
			} else {
				this.#flash("polishFailed");
			}
			if (this.#pending > 1) this.#set({ busy: "transcribing" });
		}
		if (generation <= this.#discardThrough) return;
		this.#insert(text);
		voiceLog(`transcribe: ${raw.length} chars inserted`);
	}

	/** "At the end": the session's raw phrases, joined and polished once, inserted now (raw when polish fails). */
	async #flushEnd(): Promise<void> {
		if (this.#raw.length === 0) return;
		const raw = this.#raw.join(" ");
		this.#raw = [];
		this.#set({ heard: 0 });
		const generation = this.#generation;
		let text = raw;
		if (this.#snapshot.polish && this.#snapshot.keyReady) {
			this.#set({ busy: "polishing" });
			const polished = await this.#polish(raw);
			if (generation <= this.#discardThrough) return;
			if (polished !== undefined) {
				text = polished;
				this.#flash("improved");
			} else {
				this.#flash("polishFailed");
			}
		}
		this.#set({ busy: undefined });
		this.#insert(text);
		voiceLog(`transcribe: ${raw.length} chars inserted at the end`);
	}

	async #polish(text: string): Promise<string | undefined> {
		try {
			const res = await fetch(workspaceRoute(POLISH_PATH, this.#workspace), {
				method: "POST",
				headers: { "Content-Type": "application/json", ...authHeaders() },
				body: JSON.stringify({ text }),
				signal: AbortSignal.timeout(POLISH_TIMEOUT_MS),
			});
			if (!res.ok) {
				voiceLog(`polish: HTTP ${res.status}`);
				return undefined;
			}
			const out = (await res.json().catch(() => null)) as { text?: unknown } | null;
			const polished = typeof out?.text === "string" ? out.text.trim() : "";
			return polished.length > 0 ? polished : undefined;
		} catch (error) {
			voiceLog(`polish: fetch failed: ${error instanceof Error ? error.message : String(error)}`);
			return undefined;
		}
	}

	#fail(generation: number, failure: DictateFailure): void {
		if (generation !== this.#generation) return;
		this.#starting = false;
		this.#generation += 1;
		this.#discardThrough = this.#generation;
		const session = this.#session;
		this.#session = undefined;
		session?.cancel();
		const speech = this.#speech;
		this.#speech = undefined;
		speech?.stop();
		voiceLog(
			`failed: ${failure.key}${"detail" in failure ? ` ${failure.detail}` : ""}${"status" in failure ? ` ${failure.status}` : ""}`,
		);
		this.#set({ ...IDLE, failure });
	}

	#insert(text: string): void {
		this.#binding?.insert(text);
	}

	#probe(): Promise<void> {
		this.#probing ??= this.#doProbe().finally(() => {
			this.#probing = undefined;
		});
		return this.#probing;
	}

	async #doProbe(): Promise<void> {
		try {
			const res = await fetch(workspaceRoute(PROBE_PATH, this.#workspace), {
				headers: { Accept: "application/json", ...authHeaders() },
				signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
			});
			if (!res.ok) {
				voiceLog(`probe: HTTP ${res.status}`);
				if (this.#snapshot.mode === "unknown") this.#set({ mode: "server" });
				return;
			}
			const out = (await res.json().catch(() => null)) as {
				mode?: unknown;
				setup?: { state?: unknown; problem?: unknown };
				key?: unknown;
			} | null;
			if (out === null) return;
			const mode: DictateMode = out.mode === "speech" ? (speechSupported() ? "speech" : "none") : "server";
			const state = typeof out.setup?.state === "string" ? out.setup.state : "unknown";
			const problem = typeof out.setup?.problem === "string" ? out.setup.problem : "";
			this.#set({
				mode,
				setup: { state: state as SetupState["state"], problem },
				keyReady: out.key === true,
			});
		} catch (error) {
			voiceLog(`probe: failed: ${error instanceof Error ? error.message : String(error)}`);
			if (this.#snapshot.mode === "unknown") this.#set({ mode: "server" });
		}
	}
}

const controllers = new Map<string, DictateController>();

/** The controller of composer `key` in `workspace`, made on first use. */
export function controllerFor(key: string, workspace: string): DictateController {
	let controller = controllers.get(key);
	if (controller === undefined) {
		controller = new DictateController(() => {
			if (controllers.get(key) === controller) controllers.delete(key);
		}, workspace);
		controllers.set(key, controller);
	}
	return controller;
}
