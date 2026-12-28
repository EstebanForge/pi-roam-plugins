//go:build windows

package main

import (
	"fmt"

	sherpaonnx "github.com/k2-fsa/sherpa-onnx-go-windows"
)

// recognizer decodes one 16 kHz mono clip to text.
type recognizer interface {
	decode(samples []float32) string
}

type sherpaRecognizer struct {
	rec *sherpaonnx.OfflineRecognizer
}

func newRecognizer(modelDir string, threads int) (recognizer, error) {
	rec := sherpaonnx.NewOfflineRecognizer(&sherpaonnx.OfflineRecognizerConfig{
		ModelConfig: sherpaonnx.OfflineModelConfig{
			Transducer: sherpaonnx.OfflineTransducerModelConfig{
				Encoder: modelDir + "/encoder.int8.onnx",
				Decoder: modelDir + "/decoder.int8.onnx",
				Joiner:  modelDir + "/joiner.int8.onnx",
			},
			Tokens:     modelDir + "/tokens.txt",
			NumThreads: threads,
			Debug:      0,
			Provider:   "cpu",
		},
	})
	if rec == nil {
		return nil, fmt.Errorf("failed to create recognizer")
	}
	return &sherpaRecognizer{rec: rec}, nil
}

func (r *sherpaRecognizer) decode(samples []float32) string {
	stream := sherpaonnx.NewOfflineStream(r.rec)
	defer sherpaonnx.DeleteOfflineStream(stream)
	stream.AcceptWaveform(16000, samples)
	r.rec.Decode(stream)
	return stream.GetResult().Text
}
