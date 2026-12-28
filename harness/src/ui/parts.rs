//! Small pieces that more than one part of the window uses.
use super::{
    look::{COLUMN, Look, MONO, SMALL},
    motion,
};
use gpui::{prelude::*, *};
use gpui_component::{
    Icon, IconName,
    button::{Button, ButtonVariants},
};
use harness::base::picture;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

/// The middle column.
pub fn column(child: impl IntoElement) -> Div {
    div().w_full().flex().justify_center().px_5().child(div().w_full().max_w(COLUMN).child(child))
}

pub fn row() -> Div {
    div().flex().items_center()
}

pub fn card(look: &Look) -> Div {
    div().border_1().border_color(look.line).bg(look.card).rounded(px(12.)).px_4().py(px(14.))
}

/// All of it, however long.
pub fn code(text: SharedString, look: &Look) -> Div {
    div().bg(look.side).rounded(px(8.)).px_3().py_2().mt_2().font_family(MONO).text_size(SMALL).child(text)
}
/// At most this high; a longer one scrolls.
pub fn code_part(id: impl Into<ElementId>, text: SharedString, look: &Look) -> Stateful<Div> {
    code(text, look).id(id).max_h(px(420.)).overflow_y_scroll()
}

pub fn icon_button(id: &'static str, icon: IconName, look: &Look) -> Button {
    Button::new(id).ghost().child(Icon::new(icon).size(px(20.)).text_color(look.text))
}

pub fn file_name(p: &Path) -> SharedString {
    p.file_name().map_or_else(|| p.to_string_lossy(), |n| n.to_string_lossy()).into_owned().into()
}

const THUMB: f32 = 76.;

fn drawable(mut frames: Vec<image::Frame>) -> Arc<RenderImage> {
    let pixels = frames.iter_mut().flat_map(|f| f.buffer_mut().pixels_mut());
    pixels.for_each(|p| p.0.swap(0, 2)); // blue comes first here
    Arc::new(RenderImage::new(frames))
}

/// A small copy of a picture, made elsewhere and kept. Cut to its shape there: a cut made while drawing would cut off the
/// round corners.
pub struct Small;
impl Asset for Small {
    type Source = PathBuf;
    type Output = Option<Arc<RenderImage>>;
    fn load(file: PathBuf, _: &mut App) -> impl Future<Output = Self::Output> + Send + 'static {
        async move {
            let inside = THUMB - 2.;
            let bytes = std::fs::read(&file).ok()?;
            // Twice as fine as it is shown, for screens with small pixels.
            picture::small(&bytes, inside as u32 * 2, 40. / inside, 178. / inside)
                .ok()
                .map(|p| drawable(vec![image::Frame::new(p)]))
        }
    }
}

/// An attached file: the picture itself, which opens large on a click, or its name.
pub fn thumb(id: impl Into<ElementId>, file: &Path, look: &Look, window: &mut Window, cx: &mut App) -> Stateful<Div> {
    let d = div().id(id).h(px(THUMB)).max_w(px(180.)).rounded(px(10.)).border_1().border_color(look.line);
    let d = d.bg(look.side).overflow_hidden();
    let small = if picture::is_one(file) { window.use_asset::<Small>(&file.to_path_buf(), cx) } else { Some(None) };
    let file = file.to_path_buf();
    match small {
        Some(Some(small)) => {
            let size = small.size(0);
            let wide = (THUMB - 2.) * size.width.0 as f32 / size.height.0 as f32;
            let shown = img(small).w(px(wide)).h(px(THUMB - 2.)).rounded(px(9.));
            d.cursor_pointer().child(shown).on_click(move |_, _, cx| Large::open(file.clone(), cx))
        }
        // It comes in a moment.
        None => d.w(px(120.)),
        Some(None) => {
            let name = div().truncate().text_size(SMALL).child(file_name(&file));
            d.px_3().flex().items_center().gap_2().child(Icon::new(IconName::File)).child(name)
        }
    }
}

/// The picture that is shown large, over everything. Kept only while it is: a whole screen is 30 MB.
#[derive(Default)]
pub struct Large(Option<Opened>);
impl Global for Large {}

struct Opened {
    file: PathBuf,
    /// None until it is read, or if it can't be.
    picture: Option<Arc<RenderImage>>,
    /// Closed before it is read, the reading ends too.
    _reading: Task<()>,
}

impl Large {
    pub fn is_open(cx: &App) -> bool {
        cx.try_global::<Large>().is_some_and(|l| l.0.is_some())
    }
    pub fn open(file: PathBuf, cx: &mut App) {
        let from = file.clone();
        let read = cx.background_spawn(async move {
            let bytes = std::fs::read(from).map_err(|e| e.to_string())?;
            picture::large(&bytes).map(drawable)
        });
        let _reading = cx.spawn(async move |cx| {
            let picture = read.await.ok();
            cx.update(|cx| {
                if let Some(opened) = &mut cx.global_mut::<Large>().0 {
                    opened.picture = picture;
                }
            });
        });
        cx.set_global(Large(Some(Opened { file, picture: None, _reading })));
    }
    pub fn close(window: &mut Window, cx: &mut App) {
        let was = std::mem::take(cx.global_mut::<Large>()).0;
        if let Some(picture) = was.and_then(|o| o.picture) {
            cx.drop_image(picture, Some(window));
        }
    }
}

pub fn draw_large(cx: &App) -> Option<impl IntoElement + use<>> {
    let opened = cx.try_global::<Large>()?.0.as_ref()?;
    let picture = opened
        .picture
        .clone()
        .map(|p| img(p).id("picture").max_w_full().max_h_full().object_fit(ObjectFit::ScaleDown).rounded(px(10.)));
    let behind = div().id("large").absolute().size_full().top_0().left_0().bg(black().opacity(0.8)).p(px(48.));
    let behind = behind.flex().items_center().justify_center().occlude().cursor_pointer();
    let behind = behind.debug_selector(|| "large".into()).on_click(|_, window, cx| Large::close(window, cx));
    let id = SharedString::from(opened.file.to_string_lossy().into_owned());
    Some(motion::appear(id, behind.children(picture)))
}

/// The window's own buttons, as wide as Windows makes them and with its signs.
pub fn window_buttons(ink: Hsla, over: Hsla, large: bool) -> Div {
    let mut signs = font("Segoe Fluent Icons");
    signs.fallbacks = Some(FontFallbacks::from_fonts(vec!["Segoe MDL2 Assets".into()])); // Windows 10
    let button = |id: &'static str, sign: &'static str, area, over: Hsla| {
        let d = row().id(id).debug_selector(move || id.into()).w(px(46.)).h_full().justify_center().occlude();
        let d = d.font(signs.clone()).text_size(px(10.)).text_color(ink).window_control_area(area);
        d.hover(move |s| s.bg(over)).child(sign)
    };
    row()
        .flex_none()
        .h_full()
        .child(button("smallest", "\u{e921}", WindowControlArea::Min, over))
        .child(button("largest", if large { "\u{e923}" } else { "\u{e922}" }, WindowControlArea::Max, over))
        .child(button("close", "\u{e8bb}", WindowControlArea::Close, rgb(0xe5484d).into()))
}

/// Two letters that stand for a folder.
pub fn badge(name: &str, look: &Look) -> Div {
    let letters = name.chars().filter(|c| c.is_alphanumeric()).take(2).collect::<String>().to_uppercase();
    let d = row().flex_none().size(px(16.)).justify_center().rounded(px(4.)).bg(look.accent.opacity(0.2));
    d.text_size(px(8.)).font_weight(FontWeight::BOLD).text_color(look.accent).child(letters)
}

/// How long ago that was, as short as it goes.
pub fn age(then: u64, now: u64) -> String {
    match now.saturating_sub(then) / 60_000 {
        0 => "now".into(),
        m @ 1..60 => format!("{m}m"),
        m @ 60..1440 => format!("{}h", m / 60),
        m => format!("{}d", m / 1440),
    }
}
