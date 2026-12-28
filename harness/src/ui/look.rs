//! The colours, light and dark, with what plugins changed. `Look::of(cx)` gives them anywhere.
use gpui::*;
use gpui_component::{Theme as Controls, ThemeMode};
use harness::schema::{Shade, Theme};

pub const FONT: &str = "Inter";
pub const MONO: &str = "Geist Mono";
/// For big words only: heavy, and its letters stand close together. See fonts/headline.py.
pub const HEADLINE: &str = "Venclave Display";
pub const HEADLINE_FILE: &[u8] = include_bytes!("../../fonts/Venclave-Display.ttf");
pub const TEXT: Pixels = px(14.5);
pub const SMALL: Pixels = px(13.);
/// Conversation, message box and plugins are this wide at most.
pub const COLUMN: Pixels = px(760.);

/// They come with the program, so it looks the same on every PC.
pub fn load_fonts(cx: &App) -> Result<()> {
    let files: [&'static [u8]; 7] = [
        HEADLINE_FILE,
        include_bytes!("../../fonts/Inter-Regular.ttf"),
        include_bytes!("../../fonts/Inter-Medium.ttf"),
        include_bytes!("../../fonts/Inter-SemiBold.ttf"),
        include_bytes!("../../fonts/Inter-Bold.ttf"),
        include_bytes!("../../fonts/GeistMono-Regular.ttf"),
        include_bytes!("../../fonts/GeistMono-Bold.ttf"),
    ];
    cx.text_system().add_fonts(files.map(std::borrow::Cow::Borrowed).to_vec())
}

/// Black or white, whichever is easier to read on a colour.
pub fn readable_on(color: Hsla) -> Hsla {
    let c = Rgba::from(color);
    let part = |x: f32| if x <= 0.04045 { x / 12.92 } else { ((x + 0.055) / 1.055).powf(2.4) };
    let light = 0.2126 * part(c.r) + 0.7152 * part(c.g) + 0.0722 * part(c.b);
    rgb(if light > 0.179 { 0x0a0a0a } else { 0xffffff }).into()
}

#[derive(Clone, Copy)]
pub struct Look {
    pub bg: Hsla,
    pub side: Hsla,
    pub card: Hsla,
    pub text: Hsla,
    pub dim: Hsla,
    pub line: Hsla,
    pub accent: Hsla,
    /// Text on the accent colour.
    pub on: Hsla,
    pub bad: Hsla,
    pub warn: Hsla,
}
impl Global for Look {}

/// Black, white and grays, and one colour: the accent. Red and yellow only warn.
const DARK: [u32; 9] = [0x000000, 0x030303, 0x111111, 0xf5f5f5, 0x8e8e8e, 0x202020, 0xe3704a, 0xff5f5f, 0xffb224];
const LIGHT: [u32; 9] = [0xffffff, 0xf7f7f7, 0xededed, 0x0f0f0f, 0x5f5f5f, 0xdadada, 0xc4532d, 0xc92a2a, 0x9a5b00];

#[cfg(test)]
pub const SHADES: [[u32; 9]; 2] = [DARK, LIGHT];

impl Look {
    pub fn of(cx: &App) -> Look {
        *cx.global::<Look>()
    }

    pub fn set(theme: &Theme, window: &Window, cx: &mut App) {
        let dark = matches!(window.appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let [bg, side, card, text, dim, line, accent, bad, warn] =
            if dark { DARK } else { LIGHT }.map(|c| Hsla::from(rgb(c)));
        let own = |s: Shade, c: Hsla| theme.get(&s).map_or(c, |c| rgb(c.0).into());
        let accent = own(Shade::Accent, accent);
        let look = Look {
            bg: own(Shade::Bg, bg),
            side: own(Shade::Side, side),
            card: own(Shade::Card, card),
            text: own(Shade::Text, text),
            dim: own(Shade::Dim, dim),
            line: own(Shade::Line, line),
            accent,
            on: readable_on(accent),
            bad,
            warn,
        };
        cx.set_global(look);
        look.controls(dark, cx);
    }

    /// The same colours for the ready-made controls.
    fn controls(self, dark: bool, cx: &mut App) {
        Controls::change(if dark { ThemeMode::Dark } else { ThemeMode::Light }, None, cx);
        Controls::update(cx, |t| {
            t.font_family = FONT.into();
            t.mono_font_family = MONO.into();
            t.font_size = TEXT;
            t.radius = px(8.);
            let (c, pale, paler) = (&mut t.colors, self.accent.opacity(0.9), self.accent.opacity(0.8));
            (c.background, c.foreground, c.muted, c.muted_foreground) = (self.bg, self.text, self.side, self.dim);
            (c.border, c.input, c.ring, c.caret, c.link) = (self.line, self.line, self.accent, self.text, self.accent);
            (c.popover, c.popover_foreground) = (self.card, self.text);
            (c.primary, c.primary_hover, c.primary_active, c.primary_foreground) = (self.accent, pale, paler, self.on);
            (c.button_primary, c.button_primary_hover) = (self.accent, pale);
            (c.button_primary_active, c.button_primary_foreground) = (paler, self.on);
            (c.button, c.button_hover, c.button_active, c.button_foreground) =
                (self.card, self.side, self.side, self.text);
            (c.accent, c.accent_foreground, c.selection) = (self.side, self.text, self.accent.opacity(0.35));
            c.switch_thumb = white();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use core::prelude::v1::test;

    #[test]
    fn text_on_the_accent_can_be_read() {
        let on = |c: u32| Rgba::from(readable_on(rgb(c).into())).r > 0.5;
        assert!(on(0x2563eb) && on(0x111111));
        assert!(!on(0xe3704a) && !on(0xffd400));
    }
}
