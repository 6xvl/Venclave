package main

// The Venclave mark: five hand-cut strokes that fan out of one point into a V, and how they react.
// Every picture of it comes from here: the window, the program's icon and the files in assets (see mark_test.go).

import "math"

// A stroke is thin where they meet and fat at its end, with each side and end cut a little differently.
type stroke struct {
	angle, length float64 // degrees from straight up, and size out of 44
	foot, tip     float64 // widths
	bend, slant   float64 // how far the middle leans, and how crooked the end is cut
}

var strokes = [5]stroke{
	{-43, 47, 2.6, 8.4, 0.7, 1.1},
	{-22, 38.5, 2, 6, -0.5, -0.9},
	{-1.5, 31, 1.8, 5.2, 0.3, 0.7},
	{19.5, 37, 2, 6.4, 0.6, -0.8},
	{41, 48.5, 2.6, 7.8, -0.8, -1.2},
}

// pose is the whole mark at one moment.
type pose struct {
	s    [len(strokes)]limb
	lean float64 // degrees the whole fan is tipped to the right
	lift float64 // how far it has jumped
	bad  float64 // 0 is its own colour, 1 the colour of an error
}

type limb struct {
	open float64 // share of its angle, 1 at rest
	long float64 // share of its length, 1 at rest
	sag  float64 // degrees its end hangs outward
}

func posed(open, long float64) (p pose) {
	for i := range p.s {
		p.s[i] = limb{open, long, 0}
	}
	return
}

var (
	resting = posed(1, 1)
	folded  = posed(0.12, 0.5)
)

// mood is a reaction: what the mark does t seconds in. With no end it goes on for as long as it's shown.
type mood struct {
	move func(t float64) pose
	end  float64
}

var (
	moodRest  = mood{func(float64) pose { return resting }, 0.55}
	moodWork  = mood{working, 0}
	moodPack  = mood{packing, 0}
	moodAsk   = mood{asking, 1.9}
	moodNo    = mood{shaking, 0.9}
	moodCheer = mood{cheering, 1.5}
	moodBye   = mood{waving, 2.1}
	moodSad   = mood{wilting, 1.5}
	moodBlink = mood{blinking, 1.0}
	moodPoke  = mood{giggling, 0.9}
	moodSulk  = mood{sulking, 2.6}
	moodNod   = mood{nodding, 0.45}
)

const (
	openFor  = 0.95 // seconds the fan takes to spring open
	waveFor  = 1.7
	foldFor  = 0.4
	cycleFor = openFor + waveFor + foldFor
)

// working springs open from the middle outward, lets a wave run across and back, folds, and starts over.
func working(t float64) pose {
	t = math.Mod(t, cycleFor)
	switch {
	case t < openFor:
		p := resting
		for i := range p.s {
			late := math.Abs(float64(i)-2)*0.07 + float64(i)*0.018
			p.s[i].open = mix(folded.s[i].open, 1, spring((t-late)/(openFor-0.2)))
			p.s[i].long = mix(folded.s[i].long, 1, spring((t-late*0.6)/(openFor-0.2)))
		}
		return p
	case t < openFor+waveFor:
		p := resting
		at := 2 - 3.4*math.Cos((t-openFor)/waveFor*2*math.Pi)
		for i := range p.s {
			near := math.Exp(-math.Pow((float64(i)-at)/0.95, 2))
			p.s[i].long = 1 - 0.36*near
			p.s[i].open = 1 + 0.03*near
		}
		return p
	}
	return blend(resting, folded, smooth((t-openFor-waveFor)/foldFor))
}

// packing tucks the strokes in one after the other, from both sides, then lets them out again.
func packing(t float64) pose {
	const cycle = 2.2
	t = math.Mod(t, cycle)
	p := resting
	for i := range p.s {
		late := (2 - math.Abs(float64(i)-2)) * 0.16
		in := smooth((t-late)/0.5) - smooth((t-1.35-late*0.5)/0.6)
		p.s[i].open = mix(1, 0.2, in)
		p.s[i].long = mix(1, 0.55, in)
	}
	return p
}

// asking tips its head to one side, then a little to the other, and waits with one stroke raised.
func asking(t float64) pose {
	p := resting
	p.lean = 13*spring(t/0.8) - 21*spring((t-0.85)/0.85)
	up := spring((t - 0.25) / 0.8)
	p.s[3].long += 0.2 * up
	p.s[1].long -= 0.12 * up
	p.s[0].long -= 0.08 * up
	return p
}

// shaking is a no: quick turns that die out.
func shaking(t float64) pose {
	p := resting
	p.lean = 15 * math.Sin(t*2*math.Pi*2.8) * fade(t, 0.9)
	for i := range p.s {
		p.s[i].open = 1 - 0.14*fade(t, 0.9)*smooth(t/0.1)
	}
	return p
}

// cheering ducks, jumps twice with everything thrown wide, and lands.
func cheering(t float64) pose {
	p := resting
	duck := bump(t, 0, 0.26) + 0.5*bump(t, 0.68, 0.2)
	jump := bump(t, 0.2, 0.5) + 0.5*bump(t, 0.82, 0.4)
	p.lift = 11*jump - 2*duck
	for i := range p.s {
		side := math.Abs(float64(i)-2) / 2
		p.s[i].long = 1 + 0.17*jump - 0.26*duck
		p.s[i].open = 1 + 0.1*jump*side - 0.2*duck
		p.s[i].sag = -10 * jump * side
	}
	return p
}

// waving says goodbye twice, then folds up small and stays that way.
func waving(t float64) pose {
	p := resting
	p.lean = 14 * math.Sin(t*2*math.Pi*1.45) * smooth(t/0.2) * (1 - smooth((t-1.0)/0.4))
	return blend(p, posed(0.26, 0.66), smooth((t-1.35)/0.6))
}

// wilting flinches, shakes, turns the colour of an error and hangs its outer strokes.
func wilting(t float64) pose {
	p := resting
	p.bad = smooth(t / 0.3)
	p.lean = 9 * math.Sin(t*2*math.Pi*4) * fade(t, 0.6)
	for i := range p.s {
		side := math.Abs(float64(i)-2) / 2
		drop := spring((t - 0.45 - 0.07*side) / 0.9)
		p.s[i].sag = (12 + 24*side) * drop
		p.s[i].open = 1 + 0.12*side*drop
		p.s[i].long = 1 - (0.24-0.02*side)*drop
	}
	return p
}

// blinking shuts the fan from left to right and opens it again, for light and dark.
func blinking(t float64) pose {
	p := resting
	for i := range p.s {
		shut := smooth((t-float64(i)*0.05)/0.3) - spring((t-0.4-float64(i)*0.05)/0.5)
		p.s[i].long = 1 - 0.62*shut
		p.s[i].open = 1 - 0.1*shut
	}
	return p
}

// giggling is what a poke does: a squeeze, then every stroke wriggles on its own.
func giggling(t float64) pose {
	p := resting
	p.lift = 4 * bump(t, 0.05, 0.3)
	for i := range p.s {
		p.s[i].open = 1 - 0.2*bump(t, 0, 0.24) + 0.1*math.Sin(t*2*math.Pi*4+float64(i)*2.2)*fade(t, 0.9)*smooth(t/0.12)
		p.s[i].long = 1 + 0.13*math.Sin(t*2*math.Pi*3.4+float64(i)*1.7)*fade(t, 0.9)*smooth(t/0.12)
	}
	return p
}

// sulking is for one poke too many: it folds, turns away, and comes back when it's ready.
func sulking(t float64) pose {
	away := blend(resting, posed(0.3, 0.62), smooth(t/0.25))
	away.lean = -24 * smooth((t-0.1)/0.3)
	return blend(away, resting, spring((t-1.75)/0.8))
}

// nodding is a small yes to a key or a click.
func nodding(t float64) pose {
	p := resting
	b := bump(t, 0, 0.45)
	p.lift = -1.5 * b
	for i := range p.s {
		p.s[i].long = 1 - 0.13*b
		p.s[i].open = 1 + 0.06*b
	}
	return p
}

// feel is what the mark does about the pointer, on top of its mood.
type feel struct {
	perk  float64 // 1 when the pointer is on something good, -1 on something that ends it
	press float64 // 1 while a button is held down
	look  float64 // -1 to 1: where the pointer is, left to right
}

func (p pose) with(f feel) pose {
	p.lean += 7 * f.look
	for i := range p.s {
		p.s[i].open *= (1 + 0.05*f.perk) * (1 + 0.1*f.press)
		p.s[i].long *= (1 + 0.07*f.perk) * (1 - 0.2*f.press)
	}
	return p
}

func mix(a, b, s float64) float64 { return a + (b-a)*s }

func smooth(x float64) float64 {
	x = math.Max(0, math.Min(1, x))
	return x * x * (3 - 2*x)
}

// fade falls from 1 to 0 over the given seconds.
func fade(t, over float64) float64 { return 1 - smooth(t/over) }

// bump rises from 0 to 1 and back, starting at from.
func bump(t, from, over float64) float64 {
	if t <= from || t >= from+over {
		return 0
	}
	s := math.Sin((t - from) / over * math.Pi)
	return s * s
}

// spring goes from 0 to 1, a little past it, and settles.
func spring(x float64) float64 {
	if x <= 0 {
		return 0
	}
	if x >= 1 {
		return 1
	}
	return 1 - math.Exp(-6.2*x)*math.Cos(x*math.Pi*2.5)*(1-x)
}

func blend(a, b pose, s float64) pose {
	for i := range a.s {
		a.s[i].open = mix(a.s[i].open, b.s[i].open, s)
		a.s[i].long = mix(a.s[i].long, b.s[i].long, s)
		a.s[i].sag = mix(a.s[i].sag, b.s[i].sag, s)
	}
	a.lean, a.lift, a.bad = mix(a.lean, b.lean, s), mix(a.lift, b.lift, s), mix(a.bad, b.bad, s)
	return a
}

// motion plays moods, easing out of whatever the mark was doing so it never jumps. Times are in seconds.
type motion struct {
	from  pose
	mood  mood
	since float64
	still bool // Windows' "Animation effects" is off: only show how each mood ends
}

const easeFor = 0.3

func (m *motion) play(next mood, now float64) {
	if m.mood.move == nil {
		m.from = folded
	} else {
		m.from = m.at(now)
	}
	m.mood, m.since = next, now
}

func (m *motion) at(now float64) pose {
	t := now - m.since
	if m.still {
		if m.mood.end == 0 {
			return resting
		}
		return m.mood.move(m.mood.end)
	}
	if m.mood.end > 0 {
		t = math.Min(t, m.mood.end)
	}
	return blend(m.from, m.mood.move(t), smooth(t/easeFor))
}

func (m *motion) moving(now float64) bool {
	return !m.still && (m.mood.end == 0 || now-m.since < m.mood.end)
}

// outline is one stroke's shape around the point where all of them meet.
func (s stroke) outline(x, y, k float64, p limb, lean float64) []pointF {
	l := s.length * p.long
	tip := s.tip * (0.8 + 0.2*p.long)
	hang := p.sag
	if s.angle < 0 {
		hang = -hang
	}
	// The middle line of the stroke, which curves when it hangs.
	line := func(along float64) (float64, float64) {
		a := (s.angle*p.open + lean + hang*math.Pow(math.Max(0, along)/l, 1.5)) * math.Pi / 180
		return math.Sin(a) * along, -math.Cos(a) * along
	}
	at := func(along, side float64) pointF {
		px, py := line(along)
		ax, ay := line(along - 0.05)
		bx, by := line(along + 0.05)
		dx, dy := bx-ax, by-ay
		n := math.Hypot(dx, dy)
		return pointF{float32(x + (px-dy/n*side)*k), float32(y + (py+dx/n*side)*k)}
	}
	r := tip / 2
	mid := mix(s.foot, tip, 0.5) / 2
	return []pointF{
		at(-0.6, 0),
		at(l*0.5, -mid+s.bend),
		at(l-r*1.5+s.slant, -r),
		at(l-r*0.3+s.slant*0.6, -r*0.74),
		at(l, 0),
		at(l-r*0.3-s.slant*0.6, r*0.74),
		at(l-r*1.5-s.slant, r),
		at(l*0.5, mid+s.bend),
	}
}

// drawMark draws it with the meeting point at x, y. At size 44 the V is about 66 wide and 36 high.
func drawMark(c *canvas, x, y, size float64, p pose, col uint32) {
	k := size / 44
	for i, s := range strokes {
		c.blob(s.outline(x, y-p.lift*k, k, p.s[i], p.lean), col)
	}
}
