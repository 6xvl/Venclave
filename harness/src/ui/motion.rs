//! Every animation of the window, to be used anywhere. All of them stand still when Windows is set to show none.
//!   grow(id, edge, child)   its height follows the child's smoothly, up and down, while one edge stays where it is
//!   glide(id, child)        inside a `grow`: goes smoothly to its new place in there
//!   toward(id, value)       a number that follows another one smoothly
//!   appear(id, child)       fades in, once
//!   rise(id, draw)          draws something bigger that comes up slowly, once
use gpui::{prelude::*, *};
use std::{
    cell::Cell,
    ops::{Add, Mul, Sub},
    time::{Duration, Instant},
};

pub const QUICK: Duration = Duration::from_millis(180);

/// Fast at first, then settling.
fn settle(t: f32) -> f32 {
    1. - (1. - t).powi(3)
}

/// On its way from one value to another.
#[derive(Clone, Copy)]
struct Way<T> {
    from: T,
    to: T,
    since: Instant,
}
impl<T: Copy + Add<Output = T> + Sub<Output = T> + Mul<f32, Output = T>> Way<T> {
    fn new(from: T, to: T, cx: &App) -> Self {
        Way { from: if cx.reduce_motion() { to } else { from }, to, since: cx.background_executor().now() }
    }
    fn part(&self, cx: &App) -> f32 {
        let since = cx.background_executor().now().duration_since(self.since);
        (since.as_secs_f32() / QUICK.as_secs_f32()).min(1.)
    }
    fn now(&self, cx: &App) -> T {
        let t = self.part(cx);
        if t >= 1. { self.to } else { self.from + (self.to - self.from) * settle(t) }
    }
    fn moves(&self, cx: &App) -> bool {
        !cx.reduce_motion() && self.part(cx) < 1.
    }
}

pub fn appear<E: IntoElement + Styled + 'static>(id: impl Into<ElementId>, child: E) -> AnimationElement<E> {
    child.with_animation(id, Animation::new(QUICK).with_easing(settle), |e, t| e.opacity(t))
}

/// `draw` is given how far it is, from 0 to 1.
pub fn rise<E: IntoElement + 'static>(id: impl Into<ElementId>, draw: impl Fn(f32) -> E + 'static) -> impl IntoElement {
    let slow = Animation::new(Duration::from_millis(700)).with_easing(settle);
    div().size_full().with_animation(id, slow, move |d, t| d.child(draw(t)))
}

pub fn toward(id: impl Into<ElementId>, to: f32, window: &mut Window, cx: &mut App) -> f32 {
    let state = window.use_keyed_state(id.into(), cx, |_, cx| Way::new(to, to, cx));
    let mut way = *state.read(cx);
    if way.to != to {
        way = Way::new(way.now(cx), to, cx);
        state.update(cx, |s, _| *s = way);
    }
    if way.moves(cx) {
        window.request_animation_frame();
    }
    way.now(cx)
}

/// The edge that stays where it is while the other one moves.
#[derive(Clone, Copy, PartialEq)]
pub enum Edge {
    Top,
    Bottom,
}

pub fn grow(id: impl Into<ElementId>, edge: Edge, child: impl IntoElement) -> Grow {
    Grow { id: id.into(), edge, enters: false, child: child.into_any_element() }
}

/// The corner of a `Grow` that stays where it is, and its width.
type Frame = (Point<Pixels>, Pixels);
thread_local! {
    /// The one that is being laid out, for what glides in it: the window is laid out in one go on one thread.
    static AROUND: Cell<Option<Frame>> = const { Cell::new(None) };
}
fn inside(frame: Frame, lay_out: impl FnOnce()) {
    let outer = AROUND.replace(Some(frame));
    lay_out();
    AROUND.set(outer);
}

pub struct Grow {
    id: ElementId,
    edge: Edge,
    enters: bool,
    child: AnyElement,
}
impl Grow {
    /// It begins at no height when it is there for the first time.
    pub fn enters(mut self, yes: bool) -> Self {
        self.enters = yes;
        self
    }
}

/// How high it is, and at which width: a window that is resized is not an animation.
#[derive(Clone, Copy)]
struct Height {
    way: Way<Pixels>,
    width: Pixels,
}

impl Element for Grow {
    /// The height to show; None the first time, when the child simply takes its own.
    type RequestLayoutState = Option<Pixels>;
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }
    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        id: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Option<Pixels>) {
        let known = id
            .and_then(|id| window.with_element_state(id, |h: Option<Option<Height>>, _| (h.flatten(), h.flatten())))
            .map(|h| h.way.now(cx));
        let Some(shown) = known.or((self.enters && !cx.reduce_motion()).then_some(px(0.))) else {
            return (self.child.request_layout(window, cx), None);
        };
        let size = size(relative(1.).into(), shown.into());
        let style = Style { size, flex_shrink: 0., ..Default::default() };
        (window.request_layout(style, [], cx), Some(shown))
    }

    fn prepaint(
        &mut self,
        id: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        shown: &mut Option<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) {
        let width = bounds.size.width;
        let corner = if self.edge == Edge::Bottom { bounds.bottom_left() } else { bounds.origin };
        let own = if shown.is_none() {
            inside((corner, width), || drop(self.child.prepaint(window, cx)));
            bounds.size.height
        } else {
            let space = size(AvailableSpace::Definite(width), AvailableSpace::MinContent);
            self.child.layout_as_root(space, window, cx).height
        };
        let from = shown.unwrap_or(own);
        let moves = id.is_some_and(|id| {
            window.with_element_state(id, |known: Option<Option<Height>>, _| {
                let way = match known.flatten() {
                    Some(h) if h.width != width => Way::new(own, own, cx),
                    Some(h) if (h.way.to - own).abs() < px(0.5) => h.way,
                    _ => Way::new(from, own, cx),
                };
                (way.moves(cx) || (way.to - from).abs() >= px(0.1), Some(Height { way, width }))
            })
        });
        if moves {
            window.request_animation_frame();
        }
        if let Some(shown) = *shown {
            let above = if self.edge == Edge::Bottom { shown - own } else { px(0.) };
            window.with_content_mask(Some(ContentMask { bounds }), |window| {
                inside((corner, width), || {
                    self.child.prepaint_at(bounds.origin + point(px(0.), above), window, cx);
                })
            });
        }
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        shown: &mut Option<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        let mask = shown.map(|_| ContentMask { bounds });
        window.with_content_mask(mask, |window| self.child.paint(window, cx));
    }
}

pub fn glide(id: impl Into<ElementId>, child: impl IntoElement) -> Glide {
    Glide { id: id.into(), child: child.into_any_element() }
}

pub struct Glide {
    id: ElementId,
    child: AnyElement,
}

/// Where it is in the frame around it, and how wide that is: one that is moved or resized is not an animation.
#[derive(Clone, Copy)]
struct Spot {
    way: Way<Point<Pixels>>,
    width: Pixels,
}

impl Element for Glide {
    type RequestLayoutState = ();
    /// What of it can be seen on the way.
    type PrepaintState = Option<ContentMask<Pixels>>;

    fn id(&self) -> Option<ElementId> {
        Some(self.id.clone())
    }
    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }
    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, ()) {
        (self.child.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        id: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) -> Option<ContentMask<Pixels>> {
        let (corner, width) = AROUND.get().unwrap_or_default();
        let to = bounds.origin - corner;
        let near = |a: Point<Pixels>| (a.x - to.x).abs() < px(0.5) && (a.y - to.y).abs() < px(0.5);
        let still = Way::new(to, to, cx);
        let way = id.map_or(still, |id| {
            window.with_element_state(id, |known: Option<Option<Spot>>, _| {
                let way = match known.flatten() {
                    Some(s) if s.width == width && near(s.way.to) => s.way,
                    Some(s) if s.width == width => Way::new(s.way.now(cx), to, cx),
                    _ => still,
                };
                (way, Some(Spot { way, width }))
            })
        });
        if way.moves(cx) {
            window.request_animation_frame();
        }
        // Only up or down: a new line comes into sight at its place, and does not cross what is below.
        let straight = way.moves(cx) && way.from.x == way.to.x;
        let mask = straight.then_some(ContentMask { bounds });
        let off = way.now(cx) - to;
        window.with_content_mask(mask, |window| {
            window.with_element_offset(off, |window| self.child.prepaint(window, cx));
        });
        mask
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        mask: &mut Option<ContentMask<Pixels>>,
        window: &mut Window,
        cx: &mut App,
    ) {
        window.with_content_mask(*mask, |window| self.child.paint(window, cx));
    }
}
