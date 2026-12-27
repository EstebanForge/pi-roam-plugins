// Audio helpers shared by the dictation engines: chunk merge, mix-down, resample to the sidecar's 16 kHz and s16 WAV
// encoding. Pure functions, ported from pi-couch's web/src/chat/audio-encode.ts so the byte-level contract stays
// unit-testable without a microphone.

export function mergeChunks(chunks: readonly Float32Array[]): Float32Array {
	let total = 0;
	for (const chunk of chunks) total += chunk.length;
	const out = new Float32Array(total);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

// Resamples mono float samples to 16 kHz through OfflineAudioContext, the browser's own converter; a linear fallback
// covers contexts where offline rendering is unavailable.
export async function resampleTo16k(samples: Float32Array, fromRate: number): Promise<Float32Array> {
	if (fromRate === 16000 || samples.length === 0) return samples;
	const OfflineCtor: typeof OfflineAudioContext | undefined =
		typeof OfflineAudioContext === "undefined" ? undefined : OfflineAudioContext;
	if (OfflineCtor !== undefined) {
		try {
			const frames = Math.max(1, Math.ceil((samples.length / fromRate) * 16000));
			const off = new OfflineCtor(1, frames, 16000);
			const buf = off.createBuffer(1, samples.length, fromRate);
			buf.getChannelData(0).set(samples);
			const src = off.createBufferSource();
			src.buffer = buf;
			src.connect(off.destination);
			src.start();
			const rendered = await off.startRendering();
			return rendered.getChannelData(0);
		} catch {
			// Fall through to the linear fallback below.
		}
	}
	return linearResample(samples, fromRate, 16000);
}

/** The linear-interpolation fallback of `resampleTo16k`, exposed for its test. */
export function linearResample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
	const out = new Float32Array(Math.round((samples.length * toRate) / fromRate));
	const ratio = fromRate / toRate;
	for (let i = 0; i < out.length; i++) {
		const p = i * ratio;
		const lo = Math.floor(p);
		const fr = p - lo;
		const a = samples[lo] ?? 0;
		const b = samples[lo + 1] ?? a;
		out[i] = a * (1 - fr) + b * fr;
	}
	return out;
}

/** The average of a decoded clip's channels: a mono microphone is one, a browser's encoder may hand back two. */
export function mixDown(buffer: Pick<AudioBuffer, "numberOfChannels" | "length" | "getChannelData">): Float32Array {
	const first = buffer.getChannelData(0);
	if (buffer.numberOfChannels <= 1) return first;
	const out = new Float32Array(buffer.length);
	for (let c = 0; c < buffer.numberOfChannels; c++) {
		const data = buffer.getChannelData(c);
		for (let i = 0; i < out.length; i++) out[i] += data[i] / buffer.numberOfChannels;
	}
	return out;
}

// Encodes mono float samples as a 16-bit PCM WAV blob with the exact 44-byte canonical header the sidecar's decoder
// walks.
export function audioWav(samples: Float32Array, rate: number): Blob {
	const dataLen = samples.length * 2;
	const buf = new ArrayBuffer(44 + dataLen);
	const view = new DataView(buf);
	const str = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
	};
	str(0, "RIFF");
	view.setUint32(4, 36 + dataLen, true);
	str(8, "WAVE");
	str(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, rate, true);
	view.setUint32(28, rate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	str(36, "data");
	view.setUint32(40, dataLen, true);
	let at = 44;
	for (let i = 0; i < samples.length; i++, at += 2) {
		const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
		view.setInt16(at, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
	}
	return new Blob([buf], { type: "audio/wav" });
}

/** Chunks joined into one buffer. */
export function concatBytes(chunks: readonly Uint8Array[], total?: number): Uint8Array {
	const size = total ?? chunks.reduce((sum, chunk) => sum + chunk.length, 0);
	const out = new Uint8Array(size);
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}
