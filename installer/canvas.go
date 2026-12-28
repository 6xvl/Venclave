package main

// A thin layer over GDI+, only as much as ui.go draws with.

import (
	"math"
	"syscall"
	"unsafe"
)

var gdiplus = syscall.NewLazyDLL("gdiplus.dll")

// The directive keeps every pointer passed as uintptr alive and in place until the call is over.
//
//go:uintptrescapes
func gp(name string, args ...uintptr) {
	p := procs[name]
	if p == nil {
		p = gdiplus.NewProc(name)
		procs[name] = p
	}
	p.Call(args...)
}

var procs = map[string]*syscall.LazyProc{} // only the window's thread draws

func f(v float32) uintptr { return uintptr(math.Float32bits(v)) }

type typeface struct {
	names []string
	style uintptr
}

var (
	serif = typeface{names: []string{"Georgia", "Times New Roman"}}
	sans  = typeface{names: []string{"Segoe UI", "Arial"}}
)

func startGDIPlus() {
	var token uintptr
	in := struct {
		version  uint32
		callback uintptr
		noThread int32
		noCodecs int32
	}{version: 1}
	gp("GdiplusStartup", uintptr(unsafe.Pointer(&token)), uintptr(unsafe.Pointer(&in)), 0)
}

type canvas struct{ g uintptr }

func newCanvas(dc uintptr, scale float32) *canvas {
	c := &canvas{}
	gp("GdipCreateFromHDC", dc, uintptr(unsafe.Pointer(&c.g)))
	return c.setup(scale)
}

func (c *canvas) setup(scale float32) *canvas {
	gp("GdipSetSmoothingMode", c.g, 4)
	gp("GdipSetPixelOffsetMode", c.g, 4)
	gp("GdipSetTextRenderingHint", c.g, 4)
	gp("GdipScaleWorldTransform", c.g, f(scale), f(scale), 0)
	return c
}

func (c *canvas) free() { gp("GdipDeleteGraphics", c.g) }

func (c *canvas) clear(col uint32) { gp("GdipGraphicsClear", c.g, uintptr(col)) }

func (c *canvas) stroke(x1, y1, x2, y2, width float32, col uint32) {
	var pen uintptr
	gp("GdipCreatePen1", uintptr(col), f(width), 0, uintptr(unsafe.Pointer(&pen)))
	gp("GdipSetPenLineCap197819", pen, 2, 2, 0)
	gp("GdipDrawLine", c.g, pen, f(x1), f(y1), f(x2), f(y2))
	gp("GdipDeletePen", pen)
}

// curl is how round a blob runs through its points: 0 is straight lines.
const curl = 0.5

type pointF struct{ x, y float32 }

// blob fills a closed shape that runs softly through all of its points.
func (c *canvas) blob(pts []pointF, col uint32) {
	brush := solid(col)
	gp("GdipFillClosedCurve2", c.g, brush, uintptr(unsafe.Pointer(&pts[0])), uintptr(len(pts)), f(curl), 1)
	gp("GdipDeleteBrush", brush)
}

func (c *canvas) disc(x, y, radius float32, col uint32) {
	brush := solid(col)
	gp("GdipFillEllipse", c.g, brush, f(x-radius), f(y-radius), f(radius*2), f(radius*2))
	gp("GdipDeleteBrush", brush)
}

func (c *canvas) path(r rect, radius float32, use func(path uintptr)) {
	var p uintptr
	d := radius * 2
	gp("GdipCreatePath", 0, uintptr(unsafe.Pointer(&p)))
	gp("GdipAddPathArc", p, f(r.x), f(r.y), f(d), f(d), f(180), f(90))
	gp("GdipAddPathArc", p, f(r.x+r.w-d), f(r.y), f(d), f(d), f(270), f(90))
	gp("GdipAddPathArc", p, f(r.x+r.w-d), f(r.y+r.h-d), f(d), f(d), f(0), f(90))
	gp("GdipAddPathArc", p, f(r.x), f(r.y+r.h-d), f(d), f(d), f(90), f(90))
	gp("GdipClosePathFigure", p)
	use(p)
	gp("GdipDeletePath", p)
}

func (c *canvas) round(r rect, radius float32, col uint32) {
	c.path(r, radius, func(p uintptr) {
		brush := solid(col)
		gp("GdipFillPath", c.g, brush, p)
		gp("GdipDeleteBrush", brush)
	})
}

func (c *canvas) ring(r rect, radius float32) {
	c.path(rect{r.x - 3, r.y - 3, r.w + 6, r.h + 6}, radius+3, func(p uintptr) {
		var pen uintptr
		gp("GdipCreatePen1", uintptr(uint32(colClay)), f(1.5), 0, uintptr(unsafe.Pointer(&pen)))
		gp("GdipDrawPath", c.g, pen, p)
		gp("GdipDeletePen", pen)
	})
}

func solid(col uint32) uintptr {
	var b uintptr
	gp("GdipCreateSolidFill", uintptr(col), uintptr(unsafe.Pointer(&b)))
	return b
}

// withFont hands out a font of the first installed family, and an exact text layout.
func withFont(t typeface, size float32, use func(font, format uintptr)) {
	var family, font, generic, format uintptr
	for _, n := range t.names {
		if gp("GdipCreateFontFamilyFromName", uintptr(unsafe.Pointer(utf16(n))), 0, uintptr(unsafe.Pointer(&family))); family != 0 {
			break
		}
	}
	gp("GdipCreateFont", family, f(size), t.style, 2, uintptr(unsafe.Pointer(&font)))
	gp("GdipStringFormatGetGenericTypographic", uintptr(unsafe.Pointer(&generic)))
	gp("GdipCloneStringFormat", generic, uintptr(unsafe.Pointer(&format)))
	use(font, format)
	gp("GdipDeleteStringFormat", format)
	gp("GdipDeleteFont", font)
	gp("GdipDeleteFontFamily", family)
}

func (c *canvas) measure(s string, t typeface, size float32) float32 {
	var out rect
	in := rect{0, 0, 2000, 200}
	withFont(t, size, func(font, format uintptr) {
		gp("GdipMeasureString", c.g, uintptr(unsafe.Pointer(utf16(s))), ^uintptr(0), font, uintptr(unsafe.Pointer(&in)), format, uintptr(unsafe.Pointer(&out)), 0, 0)
	})
	return out.w
}

func (c *canvas) text(s string, t typeface, size, x, y float32, col uint32) {
	at := rect{x, y - size*0.62, 0, 0}
	c.draw(s, t, size, at, col, false)
}

// centered puts text in the middle of r, on more lines if it needs them and cut with dots if it still doesn't fit.
func (c *canvas) centered(s string, size float32, r rect, col uint32) {
	c.draw(s, sans, size, r, col, true)
}

func (c *canvas) draw(s string, t typeface, size float32, r rect, col uint32, center bool) {
	if s == "" {
		return
	}
	withFont(t, size, func(font, format uintptr) {
		if center {
			gp("GdipSetStringFormatAlign", format, 1)
			gp("GdipSetStringFormatLineAlign", format, 1)
			gp("GdipSetStringFormatFlags", format, 0x2000) // whole lines only
			gp("GdipSetStringFormatTrimming", format, 4)
		}
		brush := solid(col)
		gp("GdipDrawString", c.g, uintptr(unsafe.Pointer(utf16(s))), ^uintptr(0), font, uintptr(unsafe.Pointer(&r)), format, brush)
		gp("GdipDeleteBrush", brush)
	})
}
