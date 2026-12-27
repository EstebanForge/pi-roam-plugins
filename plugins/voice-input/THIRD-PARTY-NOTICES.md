# Third-party notices

This plugin does not ship any third-party code or models. It talks to, and by default runs, a speech server you
provide on the Pi's machine (`dictate-sidecar`, built from sherpa-onnx and the NVIDIA Parakeet TDT 0.6B v3 model):

- sherpa-onnx: Apache-2.0.
- NVIDIA Parakeet TDT 0.6B v3 (the model weights): CC BY 4.0.
- The dictation prompt template in `lib/prompt.ts` is ported from pi-couch (MIT, Copyright (c) 2026 Esteban).
- The mic icon path in `lib/icons.tsx` is Google Material Symbols "mic" (Apache-2.0).

The optional polish pass sends transcript text to a Gemini model under Google's API terms; no audio leaves the machine.
