//! The window. The shell receives the news in order and hands them to its parts; each part keeps what it shows, and
//! changes nothing by itself: it tells the core.
mod composer;
mod conversation;
mod look;
mod models;
mod motion;
mod parts;
mod plugins_page;
mod side;
mod start;
#[cfg(test)]
mod tests;

use composer::Composer;
use conversation::Conversation;
use futures::{StreamExt, channel::mpsc::UnboundedReceiver};
use gpui::{prelude::*, *};
use gpui_component::{
    Disableable, Icon, Sizable,
    button::{Button, ButtonVariants},
    input::InputState,
    menu::{DropdownMenu, PopupMenuItem},
};
use gpui_kit_assets::IconName as Lucide;
use harness::{
    chats::Core,
    schema::{Chat, Command, News, Shelf, Theme},
};
pub use look::load_fonts;
use look::{FONT, Look, SMALL, TEXT};
use parts::{Large, badge, draw_large, file_name, row, window_buttons};
use plugins_page::PluginsPage;
use std::{collections::HashSet, path::PathBuf, sync::Arc, time::Duration};

const TOAST: Duration = Duration::from_secs(5);

/// The bar at the top is a part of the window's own content.
const BAR: Pixels = px(40.);
const SIDE: f32 = 262.;
/// Names in the bar and in the list of chats.
const BIG: Pixels = px(14.);
const PLUGINS: Lucide = Lucide::Settings2;
/// What the buttons at the top left take, with the list of chats or without.
const LEFT: f32 = 206.;

#[derive(Clone, PartialEq)]
enum Page {
    Start,
    /// None: a new one.
    Chat(Option<String>),
    Plugins,
}

pub struct Shell {
    core: Arc<Core>,
    page: Page,
    /// Where one can go back to, and forward again.
    past: Vec<Page>,
    ahead: Vec<Page>,
    /// The list of chats is put away.
    narrow: bool,
    chats: Vec<Chat>,
    /// The chats have arrived. Other news can come before them.
    known: bool,
    theme: Theme,
    conversation: Entity<Conversation>,
    composer: Entity<Composer>,
    plugins: Entity<PluginsPage>,
    toast: Option<(usize, SharedString)>,
    toasts: usize,
    /// "Delete" was pressed once.
    deleting: bool,
    /// What is looked for in the list of chats.
    find: Entity<InputState>,
    /// The parts of that list that are folded.
    closed: HashSet<Shelf>,
    /// The folder of a new chat, as it was drawn.
    folder: Option<PathBuf>,
    /// The keys go here on the start page.
    start: FocusHandle,
    /// Enter was pressed there.
    pressed: bool,
}

impl Shell {
    pub fn new(core: Arc<Core>, news: UnboundedReceiver<News>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        Look::set(&Theme::default(), window, cx);
        cx.observe_window_appearance(window, |me, window, cx| {
            Look::set(&me.theme, window, cx);
            cx.notify();
        })
        .detach();
        cx.observe_global::<Large>(|_, cx| cx.notify()).detach();
        cx.observe_window_activation(window, |me, window, _| me.notice(window)).detach();
        Self::listen(news, window, cx);
        let me = Shell {
            conversation: cx.new(|cx| Conversation::new(core.clone(), cx)),
            composer: cx.new(|cx| Composer::new(core.clone(), window, cx)),
            plugins: cx.new(|_| PluginsPage::new(core.clone())),
            core,
            page: Page::Chat(None),
            past: vec![],
            ahead: vec![],
            narrow: false,
            chats: vec![],
            known: false,
            theme: Theme::default(),
            toast: None,
            toasts: 0,
            deleting: false,
            find: cx.new(|cx| InputState::new(window, cx).placeholder("Search")),
            closed: HashSet::from([Shelf::Snoozed, Shelf::Settled]),
            folder: None,
            start: cx.focus_handle(),
            pressed: false,
        };
        cx.observe(&me.find, |_, _, cx| cx.notify()).detach();
        cx.observe(&me.composer, |me, composer, cx| {
            let folder = composer.read(cx).folder();
            if me.folder.as_ref() != folder {
                me.folder = folder.cloned();
                cx.notify();
            }
        })
        .detach();
        me.composer.update(cx, |c, cx| c.focus(window, cx));
        me
    }

    /// All that has arrived is taken in at once, then drawn once.
    fn listen(mut news: UnboundedReceiver<News>, window: &mut Window, cx: &mut Context<Self>) {
        cx.spawn_in(window, async move |me, cx| {
            while let Some(next) = news.next().await {
                let mut all = vec![next];
                while let Ok(n) = news.try_recv() {
                    all.push(n);
                }
                let taken = me.update_in(cx, |me, window, cx| {
                    all.into_iter().for_each(|n| me.got(n, window, cx));
                });
                if taken.is_err() {
                    return;
                }
            }
        })
        .detach();
    }

    /// The chats are known for the first time.
    fn arrive(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let last = self.last().cloned();
        self.composer.update(cx, |c, cx| c.begin(last.as_ref(), window, cx));
        // Not if something was begun already.
        if start::wanted(last.as_ref()) && self.page == Page::Chat(None) && self.composer.read(cx).is_empty(cx) {
            self.show(Page::Start, window, cx);
        }
        #[cfg(debug_assertions)]
        self.pose(window, cx);
    }
    /// For pictures of the window: which chat to open or "plugins", and what is attached.
    #[cfg(debug_assertions)]
    fn pose(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        match std::env::var("VENCLAVE_SHOW") {
            Ok(v) if v == "plugins" => self.page = Page::Plugins,
            Ok(v) if v == "start" => self.show(Page::Start, window, cx),
            Ok(v) if v == "new" => self.go(None, window, cx),
            Ok(v) => self.go(Some(v), window, cx),
            Err(_) => {}
        }
        if let Some(v) = std::env::var_os("VENCLAVE_FILES") {
            self.composer.update(cx, |c, cx| c.attach(std::env::split_paths(&v), cx));
        }
    }

    fn got(&mut self, news: News, window: &mut Window, cx: &mut Context<Self>) {
        match news {
            News::Chats(all) => {
                self.chats = all;
                let chat = self.chat().cloned();
                match &self.page {
                    Page::Chat(Some(_)) if chat.is_none() => self.go(None, window, cx), // it was deleted
                    Page::Chat(_) => self.composer.update(cx, |c, cx| c.show(chat, window, cx)),
                    Page::Start | Page::Plugins => {}
                }
                self.tell_work(cx);
                self.notice(window);
                if !std::mem::replace(&mut self.known, true) {
                    self.arrive(window, cx);
                }
            }
            // Someone who went to another chat meanwhile stays there.
            News::Created(id) if self.page == Page::Chat(None) => {
                // What was written since belongs to it.
                let chat = self.chats.iter().find(|c| c.id == id).cloned();
                self.composer.update(cx, |c, cx| c.show(chat, window, cx));
                self.go(Some(id), window, cx);
            }
            News::Created(_) => {}
            News::Plugins(all, theme) => {
                if theme != self.theme {
                    Look::set(&theme, window, cx);
                    self.theme = theme;
                }
                self.plugins.update(cx, |p, cx| p.show(all, cx));
            }
            News::Toast(text) => self.say(text, cx),
            n @ (News::Engines(_) | News::Returned { .. }) => self.composer.update(cx, |c, cx| c.got(n, window, cx)),
            n @ (News::Opened { .. } | News::Item(..) | News::Delta(..) | News::Thinks(..) | News::Asks(..)) => {
                self.conversation.update(cx, |c, cx| c.got(n, cx));
                return; // only that part is drawn again
            }
        }
        cx.notify();
    }

    fn say(&mut self, text: String, cx: &mut Context<Self>) {
        self.toasts += 1;
        let n = self.toasts;
        self.toast = Some((n, text.into()));
        cx.spawn(async move |me, cx| {
            cx.background_executor().timer(TOAST).await;
            let _ = me.update(cx, |me, cx| {
                me.toast.take_if(|t| t.0 == n);
                cx.notify();
            });
        })
        .detach();
    }

    /// The one used last, which needn't be on top: an old one can have come back by itself.
    fn last(&self) -> Option<&Chat> {
        self.chats.iter().max_by_key(|c| c.updated)
    }
    fn chat(&self) -> Option<&Chat> {
        let Page::Chat(Some(id)) = &self.page else { return None };
        self.chats.iter().find(|c| c.id == *id)
    }

    fn go(&mut self, id: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        self.visit(Page::Chat(id), window, cx);
    }
    fn visit(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        if page != self.page {
            self.past.push(self.page.clone());
            self.ahead.clear();
        }
        self.show(page, window, cx);
    }
    /// The last page to go back or forward to. Chats that are gone, and the open page itself, are passed over.
    fn next(&self, back: bool) -> Option<usize> {
        let there = |p: &Page| !matches!(p, Page::Chat(Some(id)) if !self.chats.iter().any(|c| c.id == *id));
        let all = if back { &self.past } else { &self.ahead };
        all.iter().rposition(|p| *p != self.page && there(p))
    }
    fn step(&mut self, back: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(at) = self.next(back) else { return };
        let (from, to) = if back { (&mut self.past, &mut self.ahead) } else { (&mut self.ahead, &mut self.past) };
        let page = from.split_off(at).swap_remove(0);
        to.push(self.page.clone());
        self.show(page, window, cx);
    }
    fn show(&mut self, page: Page, window: &mut Window, cx: &mut Context<Self>) {
        self.deleting = false;
        self.page = page;
        cx.notify();
        if self.page == Page::Start {
            self.pressed = false;
            window.focus(&self.start, cx);
        }
        let Page::Chat(id) = self.page.clone() else { return };
        if id.is_none() {
            self.core.tell(Command::Look); // a local model may have been started meanwhile
        }
        let (chat, last) = (self.chat().cloned(), self.last().cloned());
        self.conversation.update(cx, |c, cx| c.open(id.clone(), cx));
        self.composer.update(cx, |c, cx| {
            match id {
                Some(_) => c.go(chat, window, cx),
                None => c.begin(last.as_ref(), window, cx),
            }
            c.focus(window, cx);
        });
        self.tell_work(cx);
        self.notice(window);
    }
    fn tell_work(&self, cx: &mut Context<Self>) {
        let since = self.chat().filter(|c| c.working).map(|c| c.updated);
        self.conversation.update(cx, |c, cx| c.works(since, cx));
    }
    fn delete(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !std::mem::replace(&mut self.deleting, true) {
            return cx.notify();
        }
        if let Some(c) = self.chat() {
            let id = c.id.clone();
            self.core.tell(Command::Remove(id.clone()));
            self.chats.retain(|c| c.id != id);
        }
        self.go(None, window, cx);
    }

    /// What a new chat begins with: a question right above the message box, which stands in the middle.
    fn draw_new(&self, look: &Look, window: &Window, cx: &Context<Self>) -> Div {
        let page =
            div().flex_1().min_h_0().overflow_hidden().flex().flex_col().justify_end().items_center().px_5().pb_3();
        if window.viewport_size().height < px(480.) {
            return page;
        }
        let ask = match &self.folder {
            Some(f) => format!("What should we build in {}?", file_name(f)),
            None => "What should we build?".into(),
        };
        let ask = div().max_w_full().truncate().text_size(px(29.)).font_weight(FontWeight::MEDIUM).child(ask);
        let some = self.folder.is_some();
        let other = div().id("other").text_size(SMALL).text_color(look.dim).cursor_pointer();
        let bright = look.text;
        let other = other.hover(move |s| s.text_color(bright));
        let other = other.child(if some { "or start without a folder" } else { "or pick a folder" });
        let other = other.on_click(cx.listener(move |me, _, _, cx| {
            me.composer.update(cx, |c, cx| if some { c.no_folder(cx) } else { c.browse(true, cx) });
        }));
        page.child(ask).child(other)
    }

    fn draw_top(&self, left: f32, look: &Look, window: &Window, cx: &Context<Self>) -> Div {
        let chat = self.chat();
        let name = if self.page == Page::Plugins { "Plugins".into() } else { chat.map_or("New chat".into(), title) };
        let new = self.folder.as_ref().filter(|_| self.page == Page::Chat(None));
        let folder = chat.map(|c| &c.cwd).filter(|d| !self.core.is_scratch(d)).or(new).map(|d| {
            let name = file_name(d);
            let badge = badge(&name, look);
            let name = div().max_w(px(200.)).truncate().text_color(look.dim).child(name);
            let slash = div().px(px(6.)).text_color(look.dim).child("/");
            row().min_w(px(60.)).gap_2().child(badge).child(name.min_w_0()).child(slash)
        });
        // Not while it asks: a second click in the same place must not be the answer.
        let more = chat.filter(|_| !self.deleting).map(|_| {
            let me = cx.weak_entity();
            let b = Button::new("more").ghost().small().tooltip("What to do with this chat");
            let b = b.child(Icon::new(Lucide::ChevronDown).size(px(14.)).text_color(look.dim));
            let b = b.dropdown_menu(move |menu, _, _| {
                let me = me.clone();
                menu.item(PopupMenuItem::new("Delete this chat").danger().on_click(move |_, window, cx| {
                    let _ = me.update(cx, |me, cx| me.delete(window, cx));
                }))
            });
            div().occlude().flex_none().debug_selector(|| "more".into()).child(b)
        });
        let sure = self.deleting.then(|| {
            let b = Button::new("remove").danger().small().label("Really delete?");
            let b = b.on_click(cx.listener(|me, _, window, cx| me.delete(window, cx)));
            div().occlude().flex_none().debug_selector(|| "delete".into()).child(b)
        });
        let name = div().min_w_0().truncate().child(name);
        let crumbs = row().flex_1().min_w_0().overflow_hidden().gap_1().children(folder).child(name).children(more);
        // As wide as there is room, never as its text would like: the window's buttons come after it.
        let bar = row().flex_1().w_0().h_full().gap_3().pr_2().text_size(BIG).font_weight(FontWeight::MEDIUM);
        let bar = bar.window_control_area(WindowControlArea::Drag).child(crumbs).children(sure);
        let buttons = window_buttons(look.text, look.card, window.is_maximized());
        row().flex_none().w_full().h(BAR).pl(px(left)).child(bar).child(buttons)
    }
    /// At the top left, whether the list of chats is there or not.
    fn draw_left(&self, look: &Look, cx: &Context<Self>) -> Div {
        let side = Button::new("side").ghost().tooltip("Show or hide the chats");
        let side = side.child(top_icon(Lucide::PanelLeft, look)).on_click(cx.listener(|me, _, _, cx| {
            me.narrow = !me.narrow;
            cx.notify();
        }));
        let name = div().id("name").px_1().text_size(BIG).font_weight(FontWeight::SEMIBOLD);
        let name = name.child("Venclave").occlude().cursor_pointer();
        let name = name.on_click(cx.listener(|me, _, window, cx| me.visit(Page::Start, window, cx)));
        let step = |id, icon, tip: &'static str, back: bool| {
            let none = self.next(back).is_none();
            let b = Button::new(id)
                .ghost()
                .disabled(none)
                .tooltip(tip)
                .child(Icon::new(icon).size(px(14.)).text_color(look.dim).when(none, |i| i.opacity(0.5)));
            div().occlude().child(b.on_click(cx.listener(move |me, _, window, cx| me.step(back, window, cx))))
        };
        let bar =
            row().absolute().top_0().left_0().h(BAR).w(px(LEFT)).pl_2().child(div().occlude().child(side)).child(name);
        bar.child(step("back", Lucide::ArrowLeft, "Back", true)).child(step(
            "ahead",
            Lucide::ArrowRight,
            "Forward",
            false,
        ))
    }
}

fn top_icon(icon: Lucide, look: &Look) -> Icon {
    Icon::new(icon).size(px(16.)).text_color(look.dim)
}

impl Render for Shell {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let look = Look::of(cx);
        let wide = motion::toward("side", if self.narrow { 0. } else { SIDE }, window, cx);
        let toast = self.toast.clone().map(|(n, t)| {
            let t = div().bg(look.text).text_color(look.bg).rounded(px(8.)).px_4().py(px(10.)).child(t);
            div().absolute().bottom_5().right_5().max_w(px(360.)).child(motion::appear(("toast", n), t))
        });
        let all = div().size_full().relative().flex().bg(look.bg).text_color(look.text);
        let all = all.capture_key_down(|e: &KeyDownEvent, window, cx| {
            if e.keystroke.key == "escape" && Large::is_open(cx) {
                Large::close(window, cx);
                cx.stop_propagation();
            }
        });
        let all = all.font_family(FONT).text_size(TEXT).line_height(relative(1.55));
        if !self.known {
            return all; // for a moment: it isn't clear yet what to begin with
        }
        if self.page == Page::Start {
            return all.child(self.draw_start(window, cx)).children(toast);
        }
        let page = div().flex_1().min_h_0().flex().flex_col();
        let page = if self.page == Page::Plugins {
            page.child(self.plugins.clone())
        } else {
            // The first message takes the box down to where it stays.
            let high = f32::from(window.viewport_size().height);
            let new = self.page == Page::Chat(None);
            let lift = motion::toward("lift", if new { 1. } else { 0. }, window, cx) * (high / 2. - 120.).max(0.);
            let page = if new {
                page.child(self.draw_new(&look, window, cx))
            } else {
                page.child(div().flex_1().min_h_0().child(self.conversation.clone()))
            };
            page.child(div().flex_none().child(self.composer.clone())).child(div().flex_none().h(px(lift)))
        };
        let main = div()
            .flex_1()
            .min_w_0()
            .h_full()
            .flex()
            .flex_col()
            .child(self.draw_top(20. + (LEFT - wide).max(0.), &look, window, cx))
            .child(page);
        // It goes out to the left as a whole.
        let side = div().w(px(wide)).flex_none().h_full().overflow_hidden().flex().justify_end();
        let side = side.child(self.draw_side(&look, cx));
        all.child(side).child(main).child(self.draw_left(&look, cx)).children(draw_large(cx)).children(toast)
    }
}

fn title(c: &Chat) -> SharedString {
    if c.title.is_empty() { "New chat".into() } else { c.title.clone().into() }
}
