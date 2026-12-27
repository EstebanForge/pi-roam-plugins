// Recording state chirps, ported from pi-couch's dictate-server.ts. Own AudioContext, created lazily: the capture
// context closes with the recording, and these must survive it. Cues are decoration: any failure here must never block
// dictation.

let cueCtx: AudioContext | null = null;

export function playCue(dir: "up" | "down"): void {
	try {
		cueCtx ??= new AudioContext();
		if (cueCtx.state === "suspended") void cueCtx.resume();
		const t0 = cueCtx.currentTime;
		const dur = dir === "up" ? 0.11 : 0.14;
		const osc = cueCtx.createOscillator();
		const gain = cueCtx.createGain();
		osc.type = "sine";
		// Phone speakers barely reproduce anything under ~600 Hz, and media volume often sits low, so both cues stay
		// high and loud.
		osc.frequency.setValueAtTime(dir === "up" ? 660 : 990, t0);
		osc.frequency.exponentialRampToValueAtTime(dir === "up" ? 990 : 660, t0 + dur);
		gain.gain.setValueAtTime(0.0001, t0);
		gain.gain.exponentialRampToValueAtTime(0.22, t0 + 0.015);
		gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
		osc.connect(gain).connect(cueCtx.destination);
		osc.start(t0);
		osc.stop(t0 + dur + 0.02);
	} catch {
		// decoration only
	}
}
