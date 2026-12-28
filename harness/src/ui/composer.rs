//! The box to write in. One line while there is little in it, taller with files or a longer text. Below it, where the
//! chat works and on what.
use super::{
    look::{COLUMN, Look, TEXT},
    models,
    motion::{self, Edge},
    parts::{Small, file_name, icon_button, row, thumb},
};
use gpui::{prelude::*, *};
use gpui_component::{
    Disableable, Icon, IconName, Sizable,
    button::{Button, ButtonVariants},
    input::{Enter, InputEvent, Textarea, TextareaState},
    menu::{DropdownMenu, PopupMenuItem},
    tooltip::Tooltip,
};
use harness::{
    base::store,
    chats::Core,
    schema::{Chat, Choice, Command, EngineView, Message, Mode, Named, News},
};
use std::{collections::HashMap, path::PathBuf, rc::Rc, sync::Arc};

const LINE: f32 = 26.;
/// The height that attached files may take: one row of them in a small window, two in others.
fn files_room(window: &Window) -> f32 {
    if window.viewport_size().height < px(700.) { 100. } else { 190. }
}
/// More characters than this don't fit on the one line next to the buttons.
const ONE_LINE: usize = 70;

pub struct Composer {
    core: Arc<Core>,
    /// None: the next message begins a new one.
    chat: Option<Chat>,
    /// What a new chat runs on, and where.
    next: Choice,
    cwd: Option<PathBuf>,
    /// The new chat shall have no folder, whatever the last one had.
    bare: bool,
    /// How many lines the text may grow to.
    rows: usize,
    engines: Vec<EngineView>,
    text: Entity<TextareaState>,
    files: Vec<PathBuf>,
    /// What was written in the other chats and not sent.
    drafts: HashMap<Option<String>, Message>,
}

impl Composer {
    pub fn new(core: Arc<Core>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let text = cx.new(|cx| TextareaState::new(window, cx).auto_grow(1, 12).submit_on_enter(true));
        let typed =
            |me: &mut Self, _: &Entity<TextareaState>, e: &InputEvent, window: &mut Window, cx: &mut Context<Self>| {
                match e {
                    InputEvent::PressEnter { shift: false, .. } => me.send(window, cx),
                    _ => cx.notify(),
                }
            };
        cx.subscribe_in(&text, window, typed).detach();
        let mut me = Composer {
            core,
            chat: None,
            next: Choice::default(),
            cwd: None,
            bare: false,
            rows: 12,
            engines: vec![],
            text,
            files: vec![],
            drafts: HashMap::new(),
        };
        me.hint(window, cx);
        me
    }

    /// The open chat as it is now, or None before a new one.
    pub fn show(&mut self, chat: Option<Chat>, window: &mut Window, cx: &mut Context<Self>) {
        self.chat = chat;
        self.hint(window, cx);
        cx.notify();
    }
    /// A new chat begins where the last one was and on the same model, but never without questions because that one was.
    pub fn begin(&mut self, last: Option<&Chat>, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(c) = last {
            self.next = c.on.clone();
            if self.cwd.is_none() && !self.bare && c.cwd.is_dir() && !self.core.is_scratch(&c.cwd) {
                self.cwd = Some(c.cwd.clone());
            }
        }
        if self.next.mode == Mode::Bypass {
            self.next.mode = Mode::Ask;
        }
        self.go(None, window, cx);
    }
    /// Another chat, or none: what was written for this one waits here.
    pub fn go(&mut self, chat: Option<Chat>, window: &mut Window, cx: &mut Context<Self>) {
        let (from, to) = (self.id(), chat.as_ref().map(|c| c.id.clone()));
        if from != to {
            let text = self.text.read(cx).value().to_string();
            self.drafts.insert(from, Message { text, files: std::mem::take(&mut self.files) });
            let draft = self.drafts.remove(&to).unwrap_or_default();
            self.write(&draft.text, window, cx);
            self.files = draft.files;
        }
        self.show(chat, window, cx);
    }
    fn id(&self) -> Option<String> {
        self.chat.as_ref().map(|c| c.id.clone())
    }
    pub fn is_empty(&self, cx: &App) -> bool {
        self.files.is_empty() && self.text.read(cx).value().is_empty()
    }
    pub fn focus(&self, window: &mut Window, cx: &mut Context<Self>) {
        self.text.update(cx, |s, cx| s.focus(window, cx));
    }

    pub fn got(&mut self, news: News, window: &mut Window, cx: &mut Context<Self>) {
        match news {
            News::Engines(all) => self.engines = all,
            News::Returned { chat, message } if chat == self.id() => {
                let now = self.text.read(cx).value().to_string();
                self.write(&joined(message.text, now), window, cx);
                self.attach(message.files, cx);
            }
            News::Returned { chat, message } => {
                let draft = self.drafts.entry(chat).or_default();
                draft.text = joined(message.text, std::mem::take(&mut draft.text));
                draft.files.extend(message.files);
            }
            _ => return,
        }
        cx.notify();
    }

    fn hint(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let hint = if self.working() { "Enter to queue" } else { "What should it do?" };
        self.text.update(cx, |s, cx| s.set_placeholder(hint, window, cx));
    }
    fn working(&self) -> bool {
        self.chat.as_ref().is_some_and(|c| c.working)
    }
    fn on(&self) -> &Choice {
        self.chat.as_ref().map_or(&self.next, |c| &c.on)
    }
    /// The model, the effort or the mode, of the open chat or the next one.
    fn change(&mut self, on: Choice, cx: &mut Context<Self>) {
        match &mut self.chat {
            Some(c) => {
                self.core.tell(Command::Change(c.id.clone(), on.clone()));
                c.on = on;
            }
            None => self.next = on,
        }
        cx.notify();
    }

    fn write(&mut self, text: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.text.update(cx, |s, cx| s.set_value(text.to_string(), window, cx));
    }
    fn send(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let message = Message { text: self.text.read(cx).value().to_string(), files: std::mem::take(&mut self.files) };
        if message.is_empty() {
            return;
        }
        let chat = self.id();
        if chat.is_none() {
            self.bare = false;
        }
        self.core.tell(Command::Send { chat, cwd: self.cwd.clone(), on: self.on().clone(), message });
        self.write("", window, cx);
        cx.notify();
    }

    pub fn attach(&mut self, files: impl IntoIterator<Item = PathBuf>, cx: &mut Context<Self>) {
        for f in files {
            if f.is_file() && !self.files.contains(&f) {
                cx.remove_asset::<Small>(&f); // it may have changed since it was last shown
                self.files.push(f);
            }
        }
        cx.notify();
    }
    /// Where a new chat will work.
    pub fn folder(&self) -> Option<&PathBuf> {
        self.cwd.as_ref()
    }
    pub fn no_folder(&mut self, cx: &mut Context<Self>) {
        self.cwd = None;
        self.bare = true;
        cx.notify();
    }
    /// What it runs on, as people call it.
    pub fn model_name(&self, on: &Choice) -> SharedString {
        let models = self.engines.iter().filter(|e| e.id == on.engine).flat_map(|e| &e.models);
        models.into_iter().find(|m| m.id == on.model).map_or(&on.model, |m| &m.name).clone().into()
    }
    pub fn browse(&mut self, folder: bool, cx: &mut Context<Self>) {
        let options = PathPromptOptions { files: !folder, directories: folder, multiple: !folder, prompt: None };
        let picked = cx.prompt_for_paths(options);
        cx.spawn(async move |me, cx| {
            let Ok(Ok(Some(paths))) = picked.await else { return };
            let _ = me.update(cx, |me, cx| {
                if folder {
                    me.cwd = paths.into_iter().next();
                    me.bare = false;
                } else {
                    me.attach(paths, cx);
                }
                cx.notify();
            });
        })
        .detach();
    }
    /// Copied files are attached; a copied picture is saved first. Text is left to the box itself.
    fn paste(&mut self, item: &ClipboardItem, cx: &mut Context<Self>) -> bool {
        let mut files = vec![];
        for e in item.entries() {
            match e {
                ClipboardEntry::ExternalPaths(p) => files.extend(p.paths().to_vec()),
                ClipboardEntry::Image(i) => match self.core.keep(&i.bytes) {
                    Ok(f) => files.push(f),
                    Err(e) => store::log(&format!("a pasted picture could not be kept: {e}")),
                },
                _ => {}
            }
        }
        let any = !files.is_empty();
        self.attach(files, cx);
        any
    }

    #[cfg(test)]
    pub fn drop_files(&mut self, cx: &mut Context<Self>) {
        self.files.clear();
        cx.notify();
    }
    #[cfg(test)]
    pub fn typed(&self, cx: &App) -> String {
        self.text.read(cx).value().to_string()
    }
    #[cfg(test)]
    pub fn bypass(&mut self, cx: &mut Context<Self>) {
        self.change(Choice { mode: Mode::Bypass, ..self.on().clone() }, cx);
    }
    #[cfg(test)]
    pub fn engine(&self) -> String {
        self.on().engine.clone()
    }
    #[cfg(test)]
    pub fn mode(&self) -> Mode {
        self.on().mode
    }
    #[cfg(test)]
    pub fn knows_engines(&self) -> bool {
        !self.engines.is_empty()
    }

    // The box

    /// As many lines as leave room for the rest of the window, twelve at most.
    fn fit(&mut self, window: &Window, cx: &mut Context<Self>) {
        let files = if self.files.is_empty() { 0. } else { files_room(window) };
        let room = f32::from(window.viewport_size().height) - 200. - files;
        let rows = ((room / LINE) as usize).clamp(2, 12);
        if self.rows != rows {
            self.rows = rows;
            self.text.update(cx, |s, cx| s.set_auto_grow(1, rows, cx));
        }
    }

    fn draw_box(&self, look: &Look, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let typed = self.text.read(cx).value();
        let tall =
            self.chat.is_none() || !self.files.is_empty() || typed.contains('\n') || typed.chars().count() > ONE_LINE;
        let empty = typed.trim().is_empty() && self.files.is_empty();

        let plus = icon_button("attach", IconName::Plus, look).tooltip("Attach files or pictures");
        let plus = plus.on_click(cx.listener(|me, _, _, cx| me.browse(false, cx)));
        let mic = icon_button("mic", IconName::Mic, look).tooltip("Dictate");
        let mic = mic.on_click(cx.listener(|me, _, window, cx| {
            me.focus(window, cx);
            dictate();
        }));
        let go = if self.working() && empty { self.draw_stop(look, cx) } else { self.draw_send(empty, look, cx) };
        let me = cx.weak_entity();
        let text = Textarea::new(&self.text).large().appearance(false).bordered(false).aria_label("Message");
        let text = text.on_paste(move |item, _, cx| me.update(cx, |me, cx| me.paste(item, cx)).unwrap_or(false));
        // The key that sent the message must not also end up as a line in it.
        let text =
            div().flex_1().min_w_0().child(text).on_action(|_: &Enter, _, _| {}).debug_selector(|| "box-text".into());
        let text = motion::glide("composer-text", text);

        let card = div()
            .id("composer")
            .debug_selector(|| "box".into())
            .w_full()
            .bg(look.card)
            .border_1()
            .border_color(look.line)
            .rounded(px(18.))
            .p(px(9.));
        let card = card.on_drop(cx.listener(|me, p: &ExternalPaths, _, cx| me.attach(p.paths().to_vec(), cx)));
        let inside = if tall {
            let buttons = row().child(plus).child(div().flex_1()).child(mic).child(div().w_1()).child(go);
            div()
                .w_full()
                .flex()
                .flex_col()
                .gap_2()
                .children(self.draw_files(look, window, cx))
                .child(text)
                .child(buttons)
        } else {
            row().w_full().gap_1().child(plus).child(text).child(mic).child(go)
        };
        // The frame itself grows, upwards: what is at the bottom stays there.
        card.child(motion::grow("composer-height", Edge::Bottom, inside)).into_any_element()
    }

    /// More files than fit are scrolled to.
    fn draw_files(&self, look: &Look, window: &mut Window, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        if self.files.is_empty() {
            return None;
        }
        let mut all = div().flex().flex_wrap().gap_2().p_1();
        for (i, f) in self.files.iter().enumerate() {
            let close = Icon::new(IconName::Close).size(px(12.));
            let drop = row().id(("drop", i)).absolute().top_1().right_1().size(px(20.)).justify_center().rounded_full();
            let drop = drop.bg(look.bg).cursor_pointer().child(close).on_click(cx.listener(move |me, _, _, cx| {
                if i < me.files.len() {
                    me.files.remove(i);
                }
                cx.notify();
            }));
            let id = SharedString::from(f.to_string_lossy().into_owned());
            let shown = thumb(("file", i), f, look, window, cx);
            all = all.child(motion::appear(id, div().relative().child(shown).child(drop)));
        }
        Some(div().id("files").w_full().max_h(px(files_room(window))).overflow_y_scroll().child(all))
    }

    fn draw_stop(&self, look: &Look, cx: &Context<Self>) -> Stateful<Div> {
        let hover = look.side;
        let square = div().size(px(15.)).rounded(px(3.)).bg(look.text);
        round("stop").cursor_pointer().hover(move |s| s.bg(hover)).child(square).on_click(cx.listener(|me, _, _, _| {
            if let Some(c) = &me.chat {
                me.core.tell(Command::Stop(c.id.clone()));
            }
        }))
    }
    fn draw_send(&self, empty: bool, look: &Look, cx: &Context<Self>) -> Stateful<Div> {
        let arrow = Icon::new(IconName::ArrowUp).size(px(20.)).text_color(look.on);
        let b =
            round("send").bg(look.accent).child(arrow).on_click(cx.listener(|me, _, window, cx| me.send(window, cx)));
        if empty { b.opacity(0.45) } else { b.cursor_pointer().hover(|s| s.opacity(0.9)) }
    }

    // The line below

    /// A quiet button that opens a list; the chosen one is marked.
    fn menu(
        &self,
        id: &'static str,
        label: impl Into<SharedString>,
        color: Hsla,
        items: Vec<(SharedString, Choice)>,
        cx: &Context<Self>,
    ) -> impl IntoElement {
        let (me, now) = (cx.weak_entity(), self.on().clone());
        let label = div().text_size(TEXT).text_color(color).child(label.into());
        let button = Button::new(id).ghost().disabled(self.working()).child(label);
        button.dropdown_menu_with_anchor(Anchor::BottomRight, move |menu, _, _| {
            items.iter().cloned().fold(menu, |menu, (title, on)| {
                let (me, now) = (me.clone(), on == now);
                menu.item(PopupMenuItem::new(title).checked(now).on_click(move |_, _, cx| {
                    let _ = me.update(cx, |me, cx| me.change(on.clone(), cx));
                }))
            })
        })
    }
    /// Every option of a list from the schema, as a choice.
    fn options<T: Named>(&self, set: impl Fn(&mut Choice, T)) -> Vec<(SharedString, Choice)> {
        let one = |x: &T| {
            let mut on = self.on().clone();
            set(&mut on, *x);
            (x.label().into(), on)
        };
        T::ALL.iter().map(one).collect()
    }

    fn draw_place(&self, look: &Look, cx: &Context<Self>) -> Div {
        let small = |icon: Icon| icon.size(px(17.));
        let cwd = self.chat.as_ref().map(|c| &c.cwd).or(self.cwd.as_ref().filter(|_| self.chat.is_none()));
        let cwd = cwd.filter(|d| !self.core.is_scratch(d));
        let name = div().max_w(px(180.)).truncate().child(cwd.map_or("No folder".into(), |d| file_name(d)));
        let name =
            row().gap_2().text_size(TEXT).text_color(look.text).child(small(Icon::new(IconName::Folder))).child(name);
        let tip = cwd.map_or("It works in an empty folder of its own".into(), |d| d.to_string_lossy().into_owned());
        let folder = Button::new("folder").ghost().disabled(self.chat.is_some()).child(name).tooltip(tip);
        let folder = folder.on_click(cx.listener(|me, _, _, cx| me.browse(true, cx)));
        let laptop = small(Icon::new(gpui_kit_assets::IconName::Laptop));
        let waiting = self.chat.as_ref().map_or(0, |c| c.unsent.len());
        let waiting = (waiting > 0).then(|| div().px_2().text_color(look.dim).child(format!("{waiting} waiting")));
        let clear = (self.chat.is_none() && cwd.is_some()).then(|| {
            let x = Icon::new(IconName::Close).size(px(14.)).text_color(look.dim);
            Button::new("no-folder")
                .ghost()
                .child(x)
                .tooltip("No folder")
                .on_click(cx.listener(|me, _, _, cx| me.no_folder(cx)))
        });
        row().child(folder).children(clear).child(row().gap_2().px_2().child(laptop).child("Local")).children(waiting)
    }

    fn draw_mode(&self, look: &Look, cx: &Context<Self>) -> Div {
        let (on, bypass) = (self.on(), self.on().mode == Mode::Bypass);
        let color = if bypass { look.warn } else { look.dim };
        let menu = self.menu("mode", on.mode.label(), color, self.options(|on, m| on.mode = m), cx);
        let close = Icon::new(IconName::Close).size(px(16.)).text_color(look.text);
        let close =
            Button::new("no-bypass").ghost().disabled(self.working()).child(close).tooltip("Ask before changes again");
        let close = close.on_click(cx.listener(|me, _, _, cx| {
            let on = Choice { mode: Mode::Ask, ..me.on().clone() };
            me.change(on, cx);
        }));
        row().rounded(px(7.)).child(menu).when(bypass, |d| d.bg(look.card).child(close))
    }

    /// How full the chat's memory is.
    fn draw_memory(&self, look: &Look) -> impl IntoElement + use<> {
        let full = self.chat.as_ref().map_or(0., |c| c.context);
        let color = if full > 0.8 { look.bad } else { look.warn };
        let shown = if full > 0. { full.max(0.2) } else { 0. };
        let bar = div().h_full().rounded_full().bg(color).w(relative(shown));
        let pill = div().id("memory").w(px(28.)).h(px(12.)).p(px(2.)).rounded_full().bg(look.line).child(bar);
        pill.tooltip(move |window, cx| {
            Tooltip::new(format!("The chat's memory is {:.0} % full", full * 100.)).build(window, cx)
        })
    }

    fn draw_below(&self, look: &Look, cx: &Context<Self>) -> Div {
        let me = cx.weak_entity();
        let choose = Rc::new(move |on: &Choice, cx: &mut App| {
            let _ = me.update(cx, |me, cx| me.change(on.clone(), cx));
        });
        let models = models::button(&self.engines, self.on(), self.working(), look, choose);
        let right = row().child(models).child(self.draw_mode(look, cx)).child(div().w_2());
        row()
            .w_full()
            .px_1()
            .child(self.draw_place(look, cx))
            .child(div().flex_1())
            .child(right)
            .child(self.draw_memory(look))
    }
}

impl Render for Composer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.fit(window, cx);
        let look = Look::of(cx);
        let inside = div().w_full().max_w(COLUMN).flex().flex_col().gap(px(6.));
        let inside = inside.child(self.draw_box(&look, window, cx)).child(self.draw_below(&look, cx));
        let area = div().debug_selector(|| "composer".into()).w_full().flex().justify_center();
        area.px_5().pt_3().pb(px(10.)).child(inside)
    }
}

fn joined(a: String, b: String) -> String {
    [a, b].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n")
}

fn round(id: &'static str) -> Stateful<Div> {
    row().id(id).size(px(34.)).justify_center().rounded(px(9.))
}

/// Windows' own dictation, which types into the box that has the focus.
fn dictate() {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{KEYEVENTF_KEYUP, VK_LWIN, keybd_event};
    let win = VK_LWIN as u8;
    for (key, up) in [(win, 0), (b'H', 0), (b'H', KEYEVENTF_KEYUP), (win, KEYEVENTF_KEYUP)] {
        unsafe { keybd_event(key, 0, up, 0) };
    }
}
