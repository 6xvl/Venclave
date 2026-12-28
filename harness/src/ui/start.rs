//! The first page after a longer break: big letters on a line, and their reflection below it.
use super::{
    Page, Shell,
    look::{HEADLINE, HEADLINE_FILE, Look, SMALL, TEXT, readable_on},
    motion,
    parts::window_buttons,
    title,
};
use gpui::{prelude::*, *};
use gpui_component::Icon;
use gpui_kit_assets::IconName as Lucide;
use harness::{base::store, schema::Chat};
use ttf_parser::{Face, OutlineBuilder};
use windows_sys::Win32::{Foundation::SYSTEMTIME, System::SystemInformation::GetLocalTime};

/// One hue, the accent's, from pale to nearly black.
#[derive(Clone, Copy)]
struct Air {
    sky: Hsla,
    ground: Hsla,
    /// Behind the second button, and under the pointer.
    soft: Hsla,
    letters: Hsla,
    ink: Hsla,
}
impl Air {
    fn of(accent: Hsla) -> Self {
        // Pale orange looks pink, so the pale ones lean to yellow a little. A gray accent stays gray.
        let shade = |s: f32, l: f32| hsla((accent.h + l * 0.022).fract(), s * (accent.s * 1.5).min(1.), l, 1.);
        Air {
            sky: shade(0.95, 0.86),
            ground: shade(0.82, 0.78),
            soft: shade(0.62, 0.7),
            letters: shade(0.82, 0.36),
            ink: shade(0.6, 0.1),
        }
    }
}
/// How far down the line is.
const LINE: f32 = 0.64;
/// Someone who was here in the last six hours goes on where they were.
const BREAK: u64 = 6 * 60 * 60 * 1000;

/// How big the greeting is, and how far down the words reach.
fn head(wide: f32) -> (f32, f32) {
    let size = (wide * 0.075).clamp(44., 96.);
    (size, TOP + size * 1.1 + 36.)
}
const TOP: f32 = 56.;
/// The part of the width that stays free at both sides.
const EDGE: f32 = 0.05;
/// The big letters are this wide for each pixel of their height.
const LONG: f32 = 1.95;

/// How high the big letters are.
fn size_in(wide: f32, high: f32) -> f32 {
    (high * 0.33).min(wide * 0.3).min(high * LINE - head(wide).1 - 28.).max(0.)
}
/// How wide the name of the last chat may be beside them, if there is room for one at all.
fn room_in(wide: f32, high: f32) -> Option<f32> {
    let free = wide * (1. - 2. * EDGE) - size_in(wide, high) * LONG - 32.;
    (free > 220.).then_some(free.min(wide * 0.36))
}

pub fn wanted(last: Option<&Chat>) -> bool {
    last.is_none_or(|c| store::now().saturating_sub(c.updated) > BREAK)
}

fn greeting() -> &'static str {
    let mut now = SYSTEMTIME::default();
    unsafe { GetLocalTime(&mut now) };
    match now.wHour {
        5..12 => "Good morning.",
        12..18 => "Good afternoon.",
        _ => "Good evening.",
    }
}

/// The outlines of the headline font's own letters, so that they can be mirrored.
struct Pen<'a> {
    path: &'a mut PathBuilder,
    place: &'a dyn Fn(f32, f32) -> Point<Pixels>,
}
impl OutlineBuilder for Pen<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.path.move_to((self.place)(x, y));
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.path.line_to((self.place)(x, y));
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        self.path.curve_to((self.place)(x, y), (self.place)(x1, y1));
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        self.path.cubic_bezier_to((self.place)(x, y), (self.place)(x1, y1), (self.place)(x2, y2));
    }
    fn close(&mut self) {
        self.path.close();
    }
}

/// `word` standing on `foot`, its capitals `high`; below 0 it hangs from there, mirrored.
fn letters(word: &str, foot: Point<Pixels>, wide: Pixels, high: Pixels) -> Option<Path> {
    let face = Face::parse(HEADLINE_FILE, 0).ok()?;
    let unit = f32::from(face.capital_height()?);
    let (mut path, mut at) = (PathBuilder::fill(), 0.);
    for letter in word.chars() {
        let glyph = face.glyph_index(letter)?;
        let place = |x: f32, y: f32| point(foot.x + wide * ((at + x) / unit), foot.y - high * (y / unit));
        face.outline_glyph(glyph, &mut Pen { path: &mut path, place: &place });
        at += f32::from(face.glyph_hor_advance(glyph)?);
    }
    path.build().ok()
}

/// They come up out of the line; `t` is how far they are.
fn scene(t: f32, air: Air) -> impl IntoElement {
    let draw = move |bounds: Bounds<Pixels>, _, window: &mut Window, _: &mut App| {
        let (wide, high) = (bounds.size.width, bounds.size.height);
        let size = px(size_in(wide.into(), high.into()));
        let line = bounds.origin + point(px(0.), high * LINE);
        let left = line.x + wide * EDGE;
        let below = Bounds::new(line, gpui::size(wide, bounds.bottom() - line.y));
        window.paint_quad(fill(below, air.ground));
        let above = Bounds::from_corners(bounds.origin, point(bounds.right(), line.y));
        let foot = point(left, line.y);
        // Round letters reach a little past the line they stand on; here it is a real one.
        window.with_content_mask(Some(ContentMask { bounds: above }), |window| {
            letters("VC", foot, size, size * t).into_iter().for_each(|p| window.paint_path(p, air.letters));
        });
        let fade = |opacity, at| linear_color_stop(air.letters.opacity(opacity), at);
        let glow = linear_gradient(180., fade(0.45, 0.), fade(0., 0.95));
        window.with_content_mask(Some(ContentMask { bounds: below }), |window| {
            letters("VC", foot, size, size * t * -0.8).into_iter().for_each(|p| window.paint_path(p, glow));
        });
        window.paint_quad(fill(Bounds::new(line, gpui::size(wide, px(3.))), air.letters));
    };
    canvas(|_, _, _| {}, draw).size_full()
}

fn bar(air: Air, large: bool) -> Div {
    let grip = div().flex_1().h_full().window_control_area(WindowControlArea::Drag);
    div().h(super::BAR).flex().child(grip).child(window_buttons(air.ink, air.soft, large))
}

impl Shell {
    pub(super) fn draw_start(&self, window: &Window, cx: &Context<Self>) -> Stateful<Div> {
        let (wide, high) = (f32::from(window.viewport_size().width), f32::from(window.viewport_size().height));
        let air = Air::of(Look::of(cx).accent);
        let last = self.last();
        let head = div().text_size(px(head(wide).0)).font_family(HEADLINE);
        let head = head.line_height(relative(1.1)).child(greeting());
        let sub = if last.is_some() { "Where were we?" } else { "What are we building first?" };
        let words = div().absolute().top(px(TOP)).left(relative(EDGE)).child(head);
        let words = words.child(div().mt_1().text_size(px(20.)).font_weight(FontWeight::MEDIUM).child(sub));

        let link = |id: &'static str, page: Page, over: Hsla| {
            let d = div().id(id).h(px(40.)).px(px(16.)).flex().flex_none().items_center().gap(px(10.));
            let d = d.rounded(px(10.)).cursor_pointer().hover(|s| s.bg(over));
            d.on_click(cx.listener(move |me, _, window, cx| me.visit(page.clone(), window, cx)))
        };
        let on = |c: &Chat, id| link(id, Page::Chat(Some(c.id.clone())), air.soft).bg(air.soft.opacity(0.55));
        let start = link("start", Page::Chat(None), air.letters.opacity(0.88))
            .bg(air.letters)
            .text_color(readable_on(air.letters))
            .ml_1();
        let key = Icon::new(Lucide::CornerDownLeft).size(px(15.)).text_color(readable_on(air.letters).opacity(0.6));
        let buttons = div().absolute().bottom(px(28.)).right(relative(EDGE)).flex().items_center().gap_1();
        let buttons = buttons.text_size(TEXT).font_weight(FontWeight::MEDIUM);
        let buttons = buttons
            .child(link("plugins", Page::Plugins, air.soft).child("Plugins"))
            .children(last.map(|c| on(c, "go-on").child("Continue")))
            .child(start.child("New chat").child(key));
        // Which chat "Continue" means stands on the line at the right.
        let name = last.zip(room_in(wide, high)).map(|(c, room)| {
            let small = div().text_size(SMALL).opacity(0.75).child("Last chat");
            let name = div().text_size(px(16.)).font_weight(FontWeight::SEMIBOLD).truncate().child(title(c));
            let d = div().absolute().bottom(relative(1. - LINE)).right(relative(EDGE)).pb(px(18.)).w(px(room));
            d.text_right().child(small).child(name)
        });

        let bar = bar(air, window.is_maximized());
        let page = div().id("start-page").size_full().relative().overflow_hidden().bg(air.sky).text_color(air.ink);
        page.track_focus(&self.start)
            // Pressed here and let go here: held longer, it would go on into the message box and send what is there.
            .on_key_down(cx.listener(|me, e: &KeyDownEvent, _, _| {
                me.pressed = e.keystroke.key == "enter" && (me.pressed || !e.is_held);
            }))
            .on_key_up(cx.listener(|me, e: &KeyUpEvent, window, cx| {
                if e.keystroke.key == "enter" && std::mem::take(&mut me.pressed) {
                    me.visit(Page::Chat(None), window, cx);
                }
            }))
            .child(div().absolute().size_full().child(motion::rise("letters", move |t| scene(t, air))))
            .child(div().absolute().top_0().left_0().w_full().child(bar))
            .child(words)
            .children(name)
            .child(buttons)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::prelude::v1::test;

    #[test]
    fn the_name_never_touches_the_letters() {
        let face = Face::parse(HEADLINE_FILE, 0).unwrap();
        let long = |l| f32::from(face.glyph_hor_advance(face.glyph_index(l).unwrap()).unwrap());
        assert!((long('V') + long('C')) / f32::from(face.capital_height().unwrap()) < LONG);
        let mut shown = 0;
        for wide in (720..2600).step_by(20) {
            for high in (420..1600).step_by(20) {
                let (wide, high) = (wide as f32, high as f32);
                let Some(room) = room_in(wide, high) else { continue };
                shown += 1;
                let end = wide * EDGE + size_in(wide, high) * LONG;
                assert!(wide * (1. - EDGE) - room > end + 30., "{wide} x {high}");
            }
        }
        assert!(shown > 1000 && room_in(1200., 760.).is_some());
    }
}
