// One dictation controller per composer, outside React: the controls-slot button and the below-slot status chip share
// it, keyed by where the composer writes, so a subagent's composer or a session switch never crosses recordings. The
// status chip owns the lifetime (it never goes into a phone's More menu): when the last part leaves, a recording stops
// and the controller is forgotten.

import type { MentionWhere } from "@earendil-works/pi-roam/v1/mentions";
import { POLISH_PATH, PROBE_PATH, TRANSCRIBE_PATH, workspaceRoute } from "../own.ts";
import { authHeaders } from "./auth.ts";
import type { DictateFailure } from "./failures.ts";
import { type Recorder, startRecorder } from "./recorder.ts";
import { type Speech, speechSupported, startSpeech } from "./speech.ts";

export type DictatePhase =
	| { readonly kind: "off" }
	| { readonly kind: "recording" }
	| { readonly kind: "transcribing" }
	| { readonly kind: "polishing" }
	| { readonly kind: "failed"; readonly failure: DictateFailure };

/** Which engine this browser gets: the Pi's sidecar when one is configured, else Web Speech, else none. */
export type DictateMode = "unknown" | "server" | "speech" | "none";

export type DictateSnapshot = {
	readonly phase: DictatePhase;
	/** The mic's rolling RMS while recording, 0 otherwise. */
	readonly level: number;
	readonly mode: DictateMode;
};

export type DictateBinding = {
	readonly insert: (text: string) => void;
	readonly focus: () => void;
};

const OFF: DictatePhase = { kind: "off" };

/** The polish pass's budget (pi-couch ADR-0019: one call, no retries, ~20s). */
const POLISH_TIMEOUT_MS = 20_000;

/** The probe's budget: the sidecar answers /healthz at once or is not there. */
const PROBE_TIMEOUT_MS = 800;

/** A composer's key: the workspace, and inside a session its session and conversation. */
export function whereKey(where: MentionWhere): string {
	return JSON.stringify([where.workspace, where.session ?? "", where.conversation ?? ""]);
}

export class DictateController {
	#snapshot: DictateSnapshot = { phase: OFF, level: 0, mode: "unknown" };
	readonly #listeners = new Set<() => void>();
	#retained = 0;
	#binding: DictateBinding | undefined;
	#recorder: Recorder | undefined;
	#speech: Speech | undefined;
	// Bumped whenever the current attempt is forgotten (cancel, release, a new start): stale callbacks check it.
	#session = 0;
	#enhance = false;
	#probing: Promise<void> | undefined;
	readonly #onEmpty: () => void;
	// The workspace whose settings the server reads for this composer (`?workspace=`).
	readonly #workspace: string;

	readonly #startRecorder: typeof startRecorder;

	constructor(onEmpty: () => void, workspace: string, start: typeof startRecorder = startRecorder) {
		this.#onEmpty = onEmpty;
		this.#workspace = workspace;
		this.#startRecorder = start;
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

	/** A part mounted: the first one probes the engine. */
	retain(): void {
		this.#retained += 1;
		if (this.#retained === 1) void this.#probe();
	}

	/** A part unmounted: the last one stops what runs and forgets the controller. */
	release(): void {
		this.#retained -= 1;
		if (this.#retained > 0) return;
		this.#retained = 0;
		this.#abandon();
		this.#onEmpty();
	}

	/** A mounted part's insert and focus, the way a finished transcript reaches the composer. */
	bind(binding: DictateBinding): void {
		this.#binding = binding;
	}

	toggle(): void {
		const { phase } = this.#snapshot;
		if (phase.kind === "recording") {
			this.#stop();
			return;
		}
		if (phase.kind === "transcribing" || phase.kind === "polishing") return;
		void this.#start();
	}

	/** Drops the recording without transcribing it, or forgets a failure. */
	cancel(): void {
		this.#abandon();
	}

	/** Forgets a failure (its Dismiss). */
	dismiss(): void {
		if (this.#snapshot.phase.kind !== "failed") return;
		this.#set({ phase: OFF, level: 0 });
	}

	#abandon(): void {
		this.#session += 1;
		const recorder = this.#recorder;
		this.#recorder = undefined;
		recorder?.cancel();
		const speech = this.#speech;
		this.#speech = undefined;
		speech?.stop();
		if (this.#snapshot.phase.kind !== "off") this.#set({ phase: OFF, level: 0 });
	}

	async #start(): Promise<void> {
		const session = ++this.#session;
		this.#set({ phase: { kind: "recording" }, level: 0 });
		if (this.#snapshot.mode === "unknown" || this.#snapshot.mode === "none") await this.#probe();
		if (session !== this.#session) return;
		const mode = this.#snapshot.mode;
		if (mode === "none") {
			this.#fail(session, { key: "micUnsupported" });
			return;
		}
		if (mode === "speech") {
			const speech = startSpeech({
				onFinal: (text) => {
					if (session === this.#session) this.#insert(text);
				},
				onEnd: () => {
					if (session === this.#session) this.#finish(session);
				},
				onError: (failure) => this.#fail(session, failure),
			});
			if (speech === null) return; // the engine already reported its failure
			this.#speech = speech;
			return;
		}
		// The polish flag may have changed in the config: refresh it without holding up the recording.
		void this.#probe();
		const recorder = await this.#startRecorder({
			transcribePath: workspaceRoute(TRANSCRIBE_PATH, this.#workspace),
			onFinal: (text) => {
				if (session === this.#session) void this.#deliver(session, text);
			},
			onError: (failure) => this.#fail(session, failure),
			onLevel: (rms) => {
				if (session === this.#session) this.#set({ level: rms });
			},
		});
		if (recorder === null) return; // the engine already reported its failure
		if (session !== this.#session) {
			recorder.cancel();
			return;
		}
		this.#recorder = recorder;
	}

	#stop(): void {
		const recorder = this.#recorder;
		this.#recorder = undefined;
		if (recorder !== undefined) {
			this.#set({ phase: { kind: "transcribing" }, level: 0 });
			recorder.stop();
			return;
		}
		const speech = this.#speech;
		this.#speech = undefined;
		if (speech !== undefined) {
			speech.stop();
			this.#set({ phase: OFF, level: 0 });
			return;
		}
		// Still starting (the permission prompt, the engine): forget this attempt.
		this.#session += 1;
		this.#set({ phase: OFF, level: 0 });
	}

	/** The raw transcript is in: polish it (fail-open) and insert the result at the caret. */
	async #deliver(session: number, raw: string): Promise<void> {
		let text = raw;
		if (this.#enhance) {
			this.#set({ phase: { kind: "polishing" } });
			const polished = await this.#polish(raw);
			if (session !== this.#session) return;
			if (polished !== undefined) text = polished;
		}
		if (session !== this.#session) return;
		this.#insert(text);
		this.#finish(session);
	}

	async #polish(text: string): Promise<string | undefined> {
		try {
			const res = await fetch(workspaceRoute(POLISH_PATH, this.#workspace), {
				method: "POST",
				headers: { "Content-Type": "application/json", ...authHeaders() },
				body: JSON.stringify({ text }),
				signal: AbortSignal.timeout(POLISH_TIMEOUT_MS),
			});
			if (!res.ok) return undefined;
			const out = (await res.json().catch(() => null)) as { text?: unknown } | null;
			const polished = typeof out?.text === "string" ? out.text.trim() : "";
			return polished.length > 0 ? polished : undefined;
		} catch {
			return undefined;
		}
	}

	#finish(session: number): void {
		if (session !== this.#session) return;
		this.#recorder = undefined;
		this.#speech = undefined;
		this.#set({ phase: OFF, level: 0 });
		this.#binding?.focus();
	}

	#fail(session: number, failure: DictateFailure): void {
		if (session !== this.#session) return;
		this.#recorder = undefined;
		this.#speech = undefined;
		this.#set({ phase: { kind: "failed", failure }, level: 0 });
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
		let configured: boolean | undefined;
		let enhance = false;
		try {
			const res = await fetch(workspaceRoute(PROBE_PATH, this.#workspace), {
				headers: { Accept: "application/json", ...authHeaders() },
				signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
			});
			if (res.ok) {
				const out = (await res.json().catch(() => null)) as { configured?: unknown; enhance?: unknown } | null;
				configured = out?.configured === true;
				enhance = out?.enhance === true;
			}
		} catch {
			// The probe failed (a timeout, a transient error): keep what we knew, assuming a configured sidecar at first.
		}
		this.#enhance = enhance;
		const mode: DictateMode =
			configured === undefined
				? this.#snapshot.mode === "unknown"
					? "server"
					: this.#snapshot.mode
				: configured
					? "server"
					: speechSupported()
						? "speech"
						: "none";
		this.#set({ mode });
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
