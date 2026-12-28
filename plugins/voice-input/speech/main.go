// pi-speech: the Pi Roam voice-input plugin's speech server (Parakeet TDT v3 via sherpa-onnx).
// Accepts 16 kHz mono s16le WAV at POST /transcribe, returns {"text": "..."}.
//
// It listens at once and loads the model in the background: /healthz says
// {"ready":false} while the model warms, {"ready":true} once it can decode,
// and /transcribe answers 503 until then.
//
// Built for each system by scripts/build-speech.mjs (see recognizer_<os>.go for
// the platform's sherpa-onnx Go module).
package main

import (
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

const maxClipBytes = 20 << 20 // 20MB, ~10 min of 16k mono s16

// decodeWav parses PCM16 mono WAV bytes. Requires 16 kHz mono; the client
// encodes it, so any mismatch is a client bug worth rejecting loudly.
func decodeWav(b []byte) ([]float32, error) {
	if len(b) < 44 || string(b[0:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return nil, fmt.Errorf("not a RIFF/WAVE file")
	}
	var rate uint32
	var bits, channels uint16
	var pcm []byte
	pos := 12
	for pos+8 <= len(b) {
		id := string(b[pos : pos+4])
		size := binary.LittleEndian.Uint32(b[pos+4 : pos+8])
		body := b[pos+8 : min(pos+8+int(size), len(b))]
		switch id {
		case "fmt ":
			if len(body) < 16 {
				return nil, fmt.Errorf("fmt chunk too short")
			}
			channels = binary.LittleEndian.Uint16(body[2:4])
			rate = binary.LittleEndian.Uint32(body[4:8])
			bits = binary.LittleEndian.Uint16(body[14:16])
		case "data":
			pcm = body
		}
		pos += 8 + int(size) + (int(size) & 1)
	}
	if len(pcm) == 0 {
		return nil, fmt.Errorf("no data chunk")
	}
	if rate != 16000 || channels != 1 || bits != 16 {
		return nil, fmt.Errorf("want 16kHz mono s16, got %dHz %dch %dbit", rate, channels, bits)
	}
	samples := make([]float32, len(pcm)/2)
	for i := range samples {
		samples[i] = float32(int16(binary.LittleEndian.Uint16(pcm[i*2:]))) / 32768
	}
	return samples, nil
}

func main() {
	addr := flag.String("addr", "127.0.0.1:8100", "listen address, loopback only")
	modelDir := flag.String("model", "", "parakeet int8 model dir (encoder/decoder/joiner int8 + tokens.txt)")
	threads := flag.Int("threads", 8, "onnxruntime intra-op threads")
	flag.Parse()
	if *modelDir == "" {
		log.Fatal("-model is required")
	}

	var ready atomic.Bool
	var recMu sync.Mutex
	var rec recognizer

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprintf(w, "{\"ready\":%t}\n", ready.Load())
	})
	mux.HandleFunc("POST /transcribe", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxClipBytes))
		if err != nil {
			http.Error(w, "clip too large", http.StatusRequestEntityTooLarge)
			return
		}
		samples, err := decodeWav(body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusUnsupportedMediaType)
			return
		}
		if !ready.Load() {
			http.Error(w, "model loading", http.StatusServiceUnavailable)
			return
		}
		t := time.Now()
		recMu.Lock()
		text := rec.decode(samples)
		recMu.Unlock()
		log.Printf("%d samples (%.1fs) in %s", len(samples), float64(len(samples))/16000, time.Since(t).Round(time.Millisecond))
		out, _ := json.Marshal(map[string]string{"text": text})
		w.Header().Set("Content-Type", "application/json")
		w.Write(append(out, '\n'))
	})

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("listening on %s (loading model)", *addr)
	go func() {
		if err := http.Serve(ln, mux); err != nil {
			log.Fatal(err)
		}
	}()

	t0 := time.Now()
	r, err := newRecognizer(*modelDir, *threads)
	if err != nil {
		log.Fatal(err)
	}
	recMu.Lock()
	rec = r
	recMu.Unlock()
	ready.Store(true)
	log.Printf("model warm in %s", time.Since(t0).Round(time.Millisecond))
	// The parent (the Pi's server) holds our standard input open; when it closes (a crash, a kill) we end too.
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		log.Printf("stdin closed, exiting")
		os.Exit(0)
	}()
	select {}
}
