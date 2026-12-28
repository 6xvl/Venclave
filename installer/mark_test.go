package main

import (
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"testing"
	"unsafe"
)

// picture runs draw on a transparent GDI+ bitmap.
func picture(w, h int, scale float32, draw func(c *canvas)) *image.NRGBA {
	buf := make([]uint32, w*h)
	var bmp uintptr
	c := &canvas{}
	gp("GdipCreateBitmapFromScan0", uintptr(w), uintptr(h), uintptr(w*4), 0x26200A, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&bmp)))
	gp("GdipGetImageGraphicsContext", bmp, uintptr(unsafe.Pointer(&c.g)))
	draw(c.setup(scale))
	gp("GdipFlush", c.g, 1)
	c.free()
	gp("GdipDisposeImage", bmp)
	im := image.NewNRGBA(image.Rect(0, 0, w, h))
	for i, p := range buf {
		im.SetNRGBA(i%w, i/w, color.NRGBA{uint8(p >> 16), uint8(p >> 8), uint8(p), uint8(p >> 24)})
	}
	return im
}

func save(t *testing.T, name string, im image.Image) {
	out, err := os.Create(name)
	if err != nil {
		t.Fatal(err)
	}
	defer out.Close()
	if err := png.Encode(out, im); err != nil {
		t.Fatal(err)
	}
}

var moods = []struct {
	name string
	mood mood
}{{"work", moodWork}, {"pack", moodPack}, {"ask", moodAsk}, {"no", moodNo}, {"cheer", moodCheer}, {"bye", moodBye}, {"sad", moodSad}, {"rest", moodRest}, {"blink", moodBlink}, {"poke", moodPoke}, {"sulk", moodSulk}, {"nod", moodNod}}

// Whatever it was doing, and whenever it is interrupted, the mark must not visibly jump into the next mood.
func TestMotionNeverJumps(t *testing.T) {
	const frame = 0.016
	gap := func(a, b pose) float64 {
		far := math.Max(math.Abs(a.lean-b.lean)/45, math.Max(math.Abs(a.lift-b.lift)/12, math.Abs(a.bad-b.bad)))
		for i := range a.s {
			far = math.Max(far, math.Max(math.Abs(a.s[i].open-b.s[i].open), math.Max(math.Abs(a.s[i].long-b.s[i].long), math.Abs(a.s[i].sag-b.s[i].sag)/90)))
		}
		return far
	}
	for _, first := range moods {
		for _, next := range moods {
			for _, cut := range []float64{0.05, 0.4, 1.1, 3} {
				m := motion{}
				m.play(first.mood, 0)
				before := m.at(0)
				for now := frame; now < cut+4; now += frame {
					if now-frame < cut && now >= cut {
						m.play(next.mood, now)
					}
					p := m.at(now)
					if g := gap(before, p); g > 0.17 {
						t.Fatalf("%s to %s at %.2f s: jumps %.2f in one frame", first.name, next.name, now, g)
					}
					before = p
				}
				if next.mood.end > 0 && m.moving(cut+4) {
					t.Fatalf("%s never comes to rest", next.name)
				}
			}
		}
	}
}

// The panel in Claude draws the same mark from mark.js. MARK_JSON=<file> writes what it must match.
func TestSamples(t *testing.T) {
	name := os.Getenv("MARK_JSON")
	if name == "" {
		t.Skip("MARK_JSON isn't set")
	}
	out := map[string][][][2]float32{}
	for _, m := range moods {
		for i := 0; i < 40; i++ {
			p := m.mood.move(float64(i) * 0.07).with(feel{0.5, 0.25, -0.4})
			var pts [][2]float32
			for k, s := range strokes {
				for _, q := range s.outline(0, -p.lift, 1, p.s[k], p.lean) {
					pts = append(pts, [2]float32{q.x, q.y})
				}
			}
			out[m.name] = append(out[m.name], pts)
		}
	}
	data, err := json.Marshal(out)
	if err == nil {
		err = os.WriteFile(name, data, 0o644)
	}
	if err != nil {
		t.Fatal(err)
	}
}

// MARK_OUT=<folder> go test -run Pictures   writes the icon sizes, the logo and a sheet of the animation.
func TestPictures(t *testing.T) {
	dir := os.Getenv("MARK_OUT")
	if dir == "" {
		t.Skip("MARK_OUT isn't set")
	}
	startGDIPlus()
	for _, n := range []struct {
		name string
		size int
	}{{"16", 16}, {"24", 24}, {"32", 32}, {"48", 48}, {"64", 64}, {"256", 256}, {"512", 512}} {
		save(t, filepath.Join(dir, n.name+".png"), picture(n.size, n.size, float32(n.size)/64, func(c *canvas) {
			c.round(rect{0, 0, 64, 64}, 14.5, light.paper)
			size := 33.0
			if n.size <= 32 {
				size = 40
			}
			drawMark(c, 32, 32+size*0.41, size, resting, colClay)
		}))
	}
	save(t, filepath.Join(dir, "mark.png"), picture(1024, 640, 14, func(c *canvas) { drawMark(c, 36.5, 40, 44, resting, colClay) }))
	path := ""
	for _, s := range strokes {
		p := s.outline(32, 45.5, 33.0/44, limb{1, 1, 0}, 0)
		n := len(p)
		path += fmt.Sprintf("M%.1f %.1f", p[0].x, p[0].y)
		for i := range p {
			a, b, c, d := p[(i+n-1)%n], p[i], p[(i+1)%n], p[(i+2)%n]
			path += fmt.Sprintf("C%.1f %.1f %.1f %.1f %.1f %.1f", b.x+(c.x-a.x)*curl/3, b.y+(c.y-a.y)*curl/3, c.x-(d.x-b.x)*curl/3, c.y-(d.y-b.y)*curl/3, c.x, c.y)
		}
		path += "Z"
	}
	svg := `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#D97757" d="` + path + `"/></svg>` + "\n"
	if err := os.WriteFile(filepath.Join(dir, "venclave.svg"), []byte(svg), 0o644); err != nil {
		t.Fatal(err)
	}
	const cols = 12
	save(t, filepath.Join(dir, "moods.png"), picture(cols*110, len(moods)*90, 1.1, func(c *canvas) {
		c.clear(light.paper)
		for row, m := range moods {
			m2 := motion{from: resting, mood: m.mood}
			long := m.mood.end
			if long == 0 {
				long = cycleFor
			}
			for i := 0; i < cols; i++ {
				p := m2.at(long * float64(i) / (cols - 1))
				drawMark(c, float64(i)*100+50, float64(row)*82+62, 44, p, tint(colClay, light.bad, float32(p.bad)*0.8))
			}
		}
	}))
}
