package main

import (
	"encoding/binary"
	"testing"
)

func TestEmbeddedSounds(t *testing.T) {
	for _, name := range []string{"open", "press", "poke", "dark", "light", "ask", "done", "bye", "failed"} {
		t.Run(name, func(t *testing.T) {
			data, err := distFS.ReadFile("dist/sounds/" + name + ".wav")
			if err != nil {
				t.Fatal(err)
			}
			if len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WAVE" || int(binary.LittleEndian.Uint32(data[4:8])) != len(data)-8 {
				t.Fatal("invalid RIFF/WAVE header")
			}
			var format, samples bool
			for chunks := data[12:]; len(chunks) != 0; {
				if len(chunks) < 8 {
					t.Fatal("incomplete chunk header")
				}
				size := int(binary.LittleEndian.Uint32(chunks[4:8]))
				padded := size + size%2
				if padded > len(chunks)-8 {
					t.Fatal("incomplete chunk")
				}
				switch string(chunks[:4]) {
				case "fmt ":
					format = size >= 16 && binary.LittleEndian.Uint16(chunks[8:10]) == 1 && binary.LittleEndian.Uint16(chunks[10:12]) != 0 && binary.LittleEndian.Uint32(chunks[12:16]) != 0
				case "data":
					samples = size > 0
				}
				chunks = chunks[8+padded:]
			}
			if !format || !samples {
				t.Fatal("missing PCM format or audio samples")
			}
		})
	}
}

func TestUnknownSound(t *testing.T) {
	play("unknown")
	if soundQueue != nil {
		t.Fatal("unknown sound started playback worker")
	}
}
