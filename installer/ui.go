package main

// The installer window: a small borderless page like Claude's own setup, drawn with plain Win32 and GDI+.
// All sizes are in 96-dpi units; the canvas scales them.

import (
	"errors"
	"math"
	"os/exec"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

const (
	winW, winH = 400, 300
)

const colClay = 0xFFD97757

type palette struct{ paper, ink, quiet, bad, button, buttonUp, buttonText uint32 }

var (
	light = palette{0xFFF0EEE5, 0xFF141413, 0xFF6B6963, 0xFFA8371F, 0xFF141413, 0xFF3A3936, 0xFFFAF9F5}
	dark  = palette{0xFF262624, 0xFFFAF9F5, 0xFFABA89F, 0xFFF0907A, 0xFFFAF9F5, 0xFFDAD7CC, 0xFF141413}
)

// tint goes from one colour to another; s runs from 0 to 1.
func tint(a, b uint32, s float32) uint32 {
	out := uint32(0xFF000000)
	for shift := 0; shift < 24; shift += 8 {
		x, y := float32(a>>shift&255), float32(b>>shift&255)
		out |= uint32(x+(y-x)*s+0.5) << shift
	}
	return out
}

func (a palette) fade(b palette, s float32) palette {
	return palette{tint(a.paper, b.paper, s), tint(a.ink, b.ink, s), tint(a.quiet, b.quiet, s), tint(a.bad, b.bad, s),
		tint(a.button, b.button, s), tint(a.buttonUp, b.buttonUp, s), tint(a.buttonText, b.buttonText, s)}
}

type screen int

const (
	scrLoading screen = iota
	scrStart
	scrMissing
	scrConfirm
	scrWorking
	scrDone
	scrFailed
)

// page is what a screen says and offers. An empty label means the control isn't there.
type page struct {
	note, primary, link string
	linkSound           string
	onPrimary, onLink   func()
	bad                 bool
}

type rect struct{ x, y, w, h float32 }

func (r rect) has(x, y float32) bool { return x >= r.x && x < r.x+r.w && y >= r.y && y < r.y+r.h }

var (
	rPrimary = rect{100, 196, 200, 38}
	rLink    = rect{140, 246, 120, 26}
	rClose   = rect{362, 10, 28, 28}
	rTheme   = rect{10, 10, 28, 28}
	rMark    = rect{y: 88, w: 70, h: 48} // x follows the name, set where that is drawn
)

const (
	hitNone = iota
	hitPrimary
	hitLink
	hitClose
	hitTheme
	hitMark
)

// Only the window's own thread touches ui. Work runs elsewhere and hands its result back with a message.
var ui struct {
	hwnd     uintptr
	scale    float32
	at       screen
	doing    string
	failure  string
	retry    func()
	doneNote string
	hover    int
	pressed  int
	focus    int // shown only once Tab is used
	mark     motion
	night    bool
	system   bool    // what Windows itself is set to
	dusk     float32 // 0 is light, 1 is dark, between them while it changes
	feel     feel
	pointer  float64 // where the pointer is, for feel.look
	pokes    []float64
	last     float64
	result   chan func()
}

func currentPage() page {
	switch ui.at {
	case scrLoading:
		return page{note: "Looking for Claude"}
	case scrWorking:
		return page{note: ui.doing}
	case scrMissing:
		if status.Problem != nil {
			return page{note: plain(status.Problem), primary: "Check again", onPrimary: check, link: "Show log", onLink: showLog, bad: true}
		}
		if !status.ClaudeFound {
			return page{note: "Install Claude Desktop from the Microsoft Store first.", primary: "Check again", onPrimary: check, bad: true}
		}
		return page{note: "Install Node.js 22 or newer first.", primary: "Check again", onPrimary: check, bad: true}
	case scrConfirm:
		return page{note: "Restore Claude's original files and remove Venclave CC? Your plugins stay.", primary: "Restore Claude", onPrimary: startUninstall, link: "Cancel", onLink: func() { show(scrStart, moodNo) }}
	case scrDone:
		return page{note: ui.doneNote, primary: "Done", onPrimary: closeWindow}
	case scrFailed:
		return page{note: ui.failure, primary: "Try again", onPrimary: ui.retry, link: "Show log", onLink: showLog, bad: true}
	}
	if status.Error != "" {
		return page{note: "Venclave CC needs repair", primary: "Repair", onPrimary: startRepair, link: "Restore Claude", linkSound: "ask", onLink: func() { show(scrConfirm, moodAsk) }, bad: true}
	}
	if status.Installed {
		return page{note: "Plugins for Claude Desktop", primary: "Update", onPrimary: startInstall, link: "Restore Claude", linkSound: "ask", onLink: func() { show(scrConfirm, moodAsk) }}
	}
	return page{note: "Plugins for Claude Desktop", primary: "Install", onPrimary: startInstall}
}

func check() {
	work(scrLoading, "", moodWork, func() func() {
		refreshStatus()
		needsRepair := status.Problem == nil && status.ClaudeFound && status.Error != ""
		return func() {
			if needsRepair {
				startRepair()
				return
			}
			if status.Problem == nil && status.ClaudeFound && status.NodePath != "" {
				show(scrStart, moodRest)
			} else {
				show(scrMissing, moodSad)
			}
		}
	})
}

func startInstall() {
	run("Installing Venclave CC", "Venclave CC is installed. Open Claude if it doesn't reopen.", moodWork, moodCheer, "done", startInstall, func() error {
		if err := install(); err != nil {
			return err
		}
		relaunchClaude()
		return nil
	})
}

func startRepair() {
	run("Repairing Venclave CC", "Venclave CC is repaired. Open Claude if it doesn't reopen.", moodWork, moodCheer, "done", startRepair, func() error {
		if err := repairFromInstaller(); err != nil {
			return err
		}
		refreshStatus()
		relaunchClaude()
		return nil
	})
}

func startUninstall() {
	run("Restoring Claude", "Claude is restored and Venclave CC is removed. Open Claude if it doesn't reopen.", moodPack, moodBye, "bye", startUninstall, uninstall)
}

func run(doing, done string, during, after mood, successSound string, retry func(), job func() error) {
	work(scrWorking, doing, during, func() func() {
		err := job()
		if errors.Is(err, errNotStarted) {
			relaunchClaude() // it was closed for a change that did not happen
		}
		return func() {
			logFailure(doing, err)
			if err != nil {
				ui.failure, ui.retry = plain(err), retry
				show(scrFailed, moodSad)
				play("failed")
				return
			}
			ui.doneNote = done
			show(scrDone, after)
			play(successSound)
		}
	})
}

// showLog opens the folder of the log in the person's own Explorer, also when setup has administrator rights.
func showLog() {
	cmd := exec.Command("explorer.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + stepLogFile() + `"`} // Explorer opens Documents when the quotes go around /select
	_ = cmd.Start()
}

func work(at screen, doing string, during mood, job func() func()) {
	ui.doing = doing
	show(at, during)
	hwnd := ui.hwnd
	go func() {
		ui.result <- job()
		pPostMessage.Call(hwnd, wmResult, 0, 0)
	}()
}

func busy() bool { return ui.at == scrLoading || ui.at == scrWorking }

func show(at screen, react mood) {
	ui.at, ui.pressed = at, hitNone
	if ui.focus != hitNone {
		ui.focus = safeChoice()
	}
	ui.mark.play(react, clock())
	animate()
	// Screen readers read the title: the drawn text itself is only a picture to them.
	title := "Venclave CC Setup"
	if n := currentPage().note; n != "" {
		title += " - " + n
	}
	pSetWindowText.Call(ui.hwnd, uintptr(unsafe.Pointer(utf16(title))))
	redraw()
}

func clock() float64 { return time.Since(started).Seconds() }

var started = time.Now()

func animate() { pSetTimer.Call(ui.hwnd, 1, 15, 0) }

// step moves everything that eases toward where it is going, and rests the timer once it's all there.
func step() {
	now := clock()
	passed := min(now-ui.last, 0.05)
	ui.last = now

	dusk := float32(0)
	if ui.night {
		dusk = 1
	}
	want := feel{}
	if !busy() {
		want.look = ui.pointer
		switch ui.hover {
		case hitPrimary, hitMark:
			want.perk = 1
		case hitLink, hitClose:
			want.perk = -1
		}
		if ui.pressed != hitNone {
			want.press = 1
		}
	}
	if ui.mark.still {
		ui.dusk, ui.feel = dusk, feel{}
	} else {
		ease := func(speed float64) float64 { return 1 - math.Exp(-passed*speed) }
		ui.dusk += (dusk - ui.dusk) * float32(ease(14))
		ui.feel.perk = mix(ui.feel.perk, want.perk, ease(16))
		ui.feel.press = mix(ui.feel.press, want.press, ease(34))
		ui.feel.look = mix(ui.feel.look, want.look, ease(7))
		far := math.Max(math.Abs(float64(dusk-ui.dusk)), math.Max(math.Abs(want.perk-ui.feel.perk), math.Max(math.Abs(want.press-ui.feel.press), math.Abs(want.look-ui.feel.look))))
		if far > 0.004 {
			redraw()
			return
		}
		ui.dusk, ui.feel = dusk, want
	}
	if !ui.mark.moving(now) {
		pKillTimer.Call(ui.hwnd, 1)
	}
	redraw()
}

func setNight(on bool) {
	ui.night = on
	frame := int32(0)
	if on {
		frame = 1
	}
	dwmapi.NewProc("DwmSetWindowAttribute").Call(ui.hwnd, 20, uintptr(unsafe.Pointer(&frame)), 4)
	animate()
}

// windowsIsDark reads the app mode chosen in Windows' settings.
func windowsIsDark() bool {
	var on, size uint32 = 1, 4
	r, _, _ := syscall.NewLazyDLL("advapi32.dll").NewProc("RegGetValueW").Call(0x80000001,
		uintptr(unsafe.Pointer(utf16(`Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`))),
		uintptr(unsafe.Pointer(utf16("AppsUseLightTheme"))), 0x10, 0, uintptr(unsafe.Pointer(&on)), uintptr(unsafe.Pointer(&size)))
	return r == 0 && on == 0
}

// safeChoice is what Enter does when nothing else is picked: never the one that removes something.
func safeChoice() int {
	if ui.at == scrConfirm {
		return hitLink
	}
	return hitPrimary
}

// react plays a mood over whatever screen is up, unless the mark is busy or there is something wrong to show.
func react(m mood) {
	if busy() || ui.at == scrFailed || ui.at == scrMissing {
		return
	}
	ui.mark.play(m, clock())
	animate()
}

// poke answers a click on the mark itself. It likes the first few.
func poke() {
	now := clock()
	recent := []float64{now}
	for _, t := range ui.pokes {
		if now-t < 4 {
			recent = append(recent, t)
		}
	}
	ui.pokes = recent
	switch {
	case len(recent) >= 6:
		ui.pokes = nil
		react(moodSulk)
	case len(recent) == 3:
		react(moodCheer)
	default:
		react(moodPoke)
	}
}

// follow turns the mark a little toward the pointer; x is in window units.
func follow(x float32) {
	ui.pointer = math.Max(-1, math.Min(1, float64(x-(rMark.x+rMark.w/2))/200))
	animate()
}

func hitAt(x, y float32) int {
	p := currentPage()
	switch {
	case p.primary != "" && rPrimary.has(x, y):
		return hitPrimary
	case p.link != "" && rLink.has(x, y):
		return hitLink
	case ui.at != scrWorking && rClose.has(x, y):
		return hitClose
	case rTheme.has(x, y):
		return hitTheme
	case !busy() && rMark.has(x, y):
		return hitMark
	}
	return hitNone
}

func activate(hit int) {
	p := currentPage()
	switch {
	case hit == hitPrimary && p.onPrimary != nil:
		play("press")
		p.onPrimary()
	case hit == hitLink && p.onLink != nil:
		sound := p.linkSound
		if sound == "" {
			sound = "press"
		}
		p.onLink()
		play(sound)
	case hit == hitClose && ui.at != scrWorking:
		play("press")
		closeWindow()
	case hit == hitTheme:
		setNight(!ui.night)
		if ui.night {
			play("dark")
		} else {
			play("light")
		}
		react(moodBlink)
	case hit == hitMark:
		poke()
		play("poke")
	}
}

func nextFocus(back bool) {
	p := currentPage()
	var stops []int
	if p.primary != "" {
		stops = append(stops, hitPrimary)
	}
	if p.link != "" {
		stops = append(stops, hitLink)
	}
	stops = append(stops, hitTheme)
	if ui.at != scrWorking {
		stops = append(stops, hitClose)
	}
	at := -1
	for i, s := range stops {
		if s == ui.focus {
			at = i
		}
	}
	switch {
	case !back:
		at = (at + 1) % len(stops)
	case at <= 0:
		at = len(stops) - 1
	default:
		at--
	}
	ui.focus = stops[at]
	react(moodNod)
	redraw()
}

func paint(c *canvas) {
	col := light.fade(dark, ui.dusk)
	c.clear(col.paper)
	p := currentPage()

	const wordSize, markW, gap = 38, 66, 8
	wordW := c.measure("Venclave CC", serif, wordSize)
	left := (winW - markW - gap - wordW) / 2
	rMark.x = left
	now := ui.mark.at(clock())
	now = now.with(ui.feel)
	drawMark(c, float64(left+markW/2), 130.5, 44, now, tint(colClay, col.bad, float32(now.bad)*0.8))
	c.text("Venclave CC", serif, wordSize, left+markW+gap, 113, col.ink)

	ink := col.quiet
	if p.bad {
		ink = col.bad
	}
	if busy() {
		c.centered(p.note, 12, rect{30, 257, winW - 60, 18}, ink)
	} else {
		c.centered(p.note, 12, rect{40, 150, winW - 80, 36}, ink)
	}

	if p.primary != "" {
		fill := col.button
		if ui.hover == hitPrimary {
			fill = col.buttonUp
		}
		c.round(rPrimary, 9, fill)
		c.centered(p.primary, 14, rPrimary, col.buttonText)
	}
	if p.link != "" {
		ink := col.quiet
		if ui.hover == hitLink {
			ink = col.ink
		}
		c.centered(p.link, 13, rLink, ink)
	}
	if ui.at != scrWorking {
		ink := col.quiet
		if ui.hover == hitClose {
			ink = col.ink
		}
		x, y := rClose.x+rClose.w/2, rClose.y+rClose.h/2
		c.stroke(x-4.5, y-4.5, x+4.5, y+4.5, 1.3, ink)
		c.stroke(x+4.5, y-4.5, x-4.5, y+4.5, 1.3, ink)
	}
	drawTheme(c, col)
	switch ui.focus {
	case hitPrimary:
		if p.primary != "" {
			c.ring(rPrimary, 9)
		}
	case hitLink:
		if p.link != "" {
			c.ring(rLink, 6)
		}
	case hitTheme:
		c.ring(rTheme, 6)
	case hitClose:
		if ui.at != scrWorking {
			c.ring(rClose, 6)
		}
	}
}

// drawTheme shows what a click brings: a moon by day and a sun by night.
func drawTheme(c *canvas, col palette) {
	ink := col.quiet
	if ui.hover == hitTheme {
		ink = col.ink
	}
	x, y := rTheme.x+rTheme.w/2, rTheme.y+rTheme.h/2
	if !ui.night {
		c.disc(x, y, 6, ink)
		c.disc(x+3.4, y-2.6, 5.2, col.paper)
		return
	}
	c.disc(x, y, 3.2, ink)
	for i := 0; i < 8; i++ {
		s, k := math.Sincos(float64(i) * math.Pi / 4)
		dx, dy := float32(s), float32(k)
		c.stroke(x+dx*5.6, y+dy*5.6, x+dx*7.2, y+dy*7.2, 1.3, ink)
	}
}

// ---- Win32 window

var (
	user32 = syscall.NewLazyDLL("user32.dll")
	gdi32  = syscall.NewLazyDLL("gdi32.dll")
	kern32 = syscall.NewLazyDLL("kernel32.dll")
	dwmapi = syscall.NewLazyDLL("dwmapi.dll")

	pPostMessage   = user32.NewProc("PostMessageW")
	pSetTimer      = user32.NewProc("SetTimer")
	pKillTimer     = user32.NewProc("KillTimer")
	pSetWindowText = user32.NewProc("SetWindowTextW")
	pInvalidate    = user32.NewProc("InvalidateRect")
	pDefWindowProc = user32.NewProc("DefWindowProcW")
	pLoadCursor    = user32.NewProc("LoadCursorW")
	pSetCursor     = user32.NewProc("SetCursor")
)

const (
	wmDestroy       = 0x0002
	wmSettingChange = 0x001A
	wmPaint         = 0x000F
	wmClose         = 0x0010
	wmEraseBkgnd    = 0x0014
	wmSetCursor     = 0x0020
	wmNCHitTest     = 0x0084
	wmNCMove        = 0x00A0
	wmKeyDown       = 0x0100
	wmTimer         = 0x0113
	wmMouseMove     = 0x0200
	wmLDown         = 0x0201
	wmLUp           = 0x0202
	wmMouseLeave    = 0x02A3
	wmNCMouseLeave  = 0x02A2
	wmDpiChanged    = 0x02E0
	wmResult        = 0x8001
)

type point struct{ x, y int32 }
type box struct{ left, top, right, bottom int32 }

func utf16(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("?")
	}
	return p
}

func attachConsole() { kern32.NewProc("AttachConsole").Call(^uintptr(0)) }

func redraw()      { pInvalidate.Call(ui.hwnd, 0, 0) }
func closeWindow() { pPostMessage.Call(ui.hwnd, wmClose, 0, 0) }

func mouse(l uintptr) (float32, float32) {
	return float32(int16(l)) / ui.scale, float32(int16(l>>16)) / ui.scale
}

func trackLeave(hwnd, flags uintptr) {
	track := struct {
		size, flags uint32
		hwnd        uintptr
		hover       uint32
	}{flags: uint32(flags), hwnd: hwnd}
	track.size = uint32(unsafe.Sizeof(track))
	user32.NewProc("TrackMouseEvent").Call(uintptr(unsafe.Pointer(&track)))
}

func setHover(h int) {
	if h != ui.hover {
		ui.hover = h
		animate()
		redraw()
	}
}

func wndProc(hwnd, msg, w, l uintptr) uintptr {
	switch msg {
	case wmPaint:
		paintWindow(hwnd)
		return 0
	case wmEraseBkgnd:
		return 1
	case wmNCHitTest:
		// Everything that isn't a control moves the window.
		pt := point{int32(int16(l)), int32(int16(l >> 16))}
		user32.NewProc("ScreenToClient").Call(hwnd, uintptr(unsafe.Pointer(&pt)))
		if hitAt(float32(pt.x)/ui.scale, float32(pt.y)/ui.scale) != hitNone {
			return 1 // HTCLIENT
		}
		return 2 // HTCAPTION
	case wmNCMove:
		setHover(hitNone)
		pt := point{int32(int16(l)), int32(int16(l >> 16))}
		user32.NewProc("ScreenToClient").Call(hwnd, uintptr(unsafe.Pointer(&pt)))
		follow(float32(pt.x) / ui.scale)
		trackLeave(hwnd, 0x12)
	case wmMouseLeave, wmNCMouseLeave:
		// The two halves of the window report leaving separately: only believe it when the pointer is really out.
		var pt point
		var b box
		user32.NewProc("GetCursorPos").Call(uintptr(unsafe.Pointer(&pt)))
		user32.NewProc("GetWindowRect").Call(hwnd, uintptr(unsafe.Pointer(&b)))
		if pt.x < b.left || pt.x >= b.right || pt.y < b.top || pt.y >= b.bottom {
			ui.pointer, ui.pressed = 0, hitNone
			setHover(hitNone)
			animate()
		}
	case wmMouseMove:
		x, y := mouse(l)
		setHover(hitAt(x, y))
		follow(x)
		trackLeave(hwnd, 2)
		return 0
	case wmSetCursor:
		if l&0xFFFF == 1 {
			cur, _, _ := pLoadCursor.Call(0, 32649) // hand
			pSetCursor.Call(cur)
			return 1
		}
	case wmLDown:
		ui.pressed, ui.focus = hitAt(mouse(l)), hitNone
		animate()
		return 0
	case wmLUp:
		hit, held := hitAt(mouse(l)), ui.pressed
		ui.pressed = hitNone
		animate()
		if hit == held {
			activate(hit)
		}
		return 0
	case wmKeyDown:
		switch w {
		case 0x09: // Tab
			shift, _, _ := user32.NewProc("GetKeyState").Call(0x10)
			nextFocus(int16(shift) < 0)
		case 0x0D, 0x20: // Enter, Space
			if l&(1<<30) != 0 {
				break // still held down from before: it was meant for the last screen
			}
			if ui.focus != hitNone {
				activate(ui.focus)
			} else {
				activate(safeChoice())
			}
		case 0x1B: // Escape
			activate(hitClose)
		}
		return 0
	case wmTimer:
		step()
		return 0
	case wmResult:
		(<-ui.result)()
		return 0
	case wmSettingChange:
		if now := windowsIsDark(); now != ui.system {
			ui.system = now
			setNight(now)
		}
	case wmDpiChanged:
		ui.scale = float32(w&0xFFFF) / 96
		b := *(**box)(unsafe.Pointer(&l)) // Windows' own memory
		user32.NewProc("SetWindowPos").Call(hwnd, 0, uintptr(b.left), uintptr(b.top), uintptr(b.right-b.left), uintptr(b.bottom-b.top), 0x14)
		redraw()
		return 0
	case wmClose:
		if ui.at == scrWorking {
			return 0 // half an install is worse than a short wait
		}
	case wmDestroy:
		user32.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	r, _, _ := pDefWindowProc.Call(hwnd, msg, w, l)
	return r
}

func runWindow() {
	if checkForUpdate() {
		return
	}
	runtime.LockOSThread()
	ui.result = make(chan func(), 1)
	user32.NewProc("SetProcessDpiAwarenessContext").Call(^uintptr(3)) // per monitor, v2
	startGDIPlus()

	inst, _, _ := kern32.NewProc("GetModuleHandleW").Call(0)
	icon, _, _ := user32.NewProc("LoadIconW").Call(inst, 1)
	arrow, _, _ := pLoadCursor.Call(0, 32512)
	class := struct {
		size, style               uint32
		proc                      uintptr
		clsExtra, wndExtra        int32
		inst, icon, cursor, brush uintptr
		menu                      uintptr
		name                      *uint16
		small                     uintptr
	}{style: 0x20000, proc: syscall.NewCallback(wndProc), inst: inst, icon: icon, cursor: arrow, name: utf16("VenclaveSetup"), small: icon}
	class.size = uint32(unsafe.Sizeof(class))
	user32.NewProc("RegisterClassExW").Call(uintptr(unsafe.Pointer(&class)))

	dpi, _, _ := user32.NewProc("GetDpiForSystem").Call()
	if dpi == 0 {
		dpi = 96
	}
	ui.scale = float32(dpi) / 96
	metric := user32.NewProc("GetSystemMetrics")
	sw, _, _ := metric.Call(0)
	sh, _, _ := metric.Call(1)
	w, h := uintptr(winW*ui.scale), uintptr(winH*ui.scale)
	const style = 0x80000000 | 0x00080000 | 0x00020000 // popup, system menu, minimize
	ui.hwnd, _, _ = user32.NewProc("CreateWindowExW").Call(0x40000, uintptr(unsafe.Pointer(class.name)), uintptr(unsafe.Pointer(utf16("Venclave CC Setup"))), style, (sw-w)/2, (sh-h)/2, w, h, 0, 0, inst, 0)
	if ui.hwnd == 0 {
		return
	}
	corner := uint32(2) // rounded, with Windows' own shadow
	dwmapi.NewProc("DwmSetWindowAttribute").Call(ui.hwnd, 33, uintptr(unsafe.Pointer(&corner)), 4)

	var effects int32 = 1
	user32.NewProc("SystemParametersInfoW").Call(0x1042, 0, uintptr(unsafe.Pointer(&effects)), 0)
	ui.mark.still = effects == 0
	ui.system = windowsIsDark()
	if setNight(ui.system); ui.night {
		ui.dusk = 1
	}

	check()
	user32.NewProc("ShowWindow").Call(ui.hwnd, 1)
	play("open")
	user32.NewProc("SetForegroundWindow").Call(ui.hwnd)

	var msg struct {
		hwnd    uintptr
		message uint32
		w, l    uintptr
		time    uint32
		pt      point
		extra   uint32
	}
	get, translate, dispatch := user32.NewProc("GetMessageW"), user32.NewProc("TranslateMessage"), user32.NewProc("DispatchMessageW")
	for {
		r, _, _ := get.Call(uintptr(unsafe.Pointer(&msg)), 0, 0, 0)
		if int32(r) <= 0 {
			return
		}
		translate.Call(uintptr(unsafe.Pointer(&msg)))
		dispatch.Call(uintptr(unsafe.Pointer(&msg)))
	}
}

func paintWindow(hwnd uintptr) {
	var ps [72]byte // PAINTSTRUCT
	dc, _, _ := user32.NewProc("BeginPaint").Call(hwnd, uintptr(unsafe.Pointer(&ps)))
	defer user32.NewProc("EndPaint").Call(hwnd, uintptr(unsafe.Pointer(&ps)))
	var b box
	user32.NewProc("GetClientRect").Call(hwnd, uintptr(unsafe.Pointer(&b)))
	w, h := uintptr(b.right), uintptr(b.bottom)

	// Drawn off screen first, so nothing flickers.
	mem, _, _ := gdi32.NewProc("CreateCompatibleDC").Call(dc)
	bmp, _, _ := gdi32.NewProc("CreateCompatibleBitmap").Call(dc, w, h)
	sel := gdi32.NewProc("SelectObject")
	old, _, _ := sel.Call(mem, bmp)
	c := newCanvas(mem, ui.scale)
	paint(c)
	c.free()
	gdi32.NewProc("BitBlt").Call(dc, 0, 0, w, h, mem, 0, 0, 0x00CC0020)
	sel.Call(mem, old)
	gdi32.NewProc("DeleteObject").Call(bmp)
	gdi32.NewProc("DeleteDC").Call(mem)
}
