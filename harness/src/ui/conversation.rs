//! What was said in the open chat. Only the rows on screen are drawn, and it follows the newest one.
use super::{
    look::{Look, MONO, SMALL},
    motion::{self, Edge},
    parts::{card, code, code_part, column, row, thumb},
};
use gpui::{prelude::*, *};
use gpui_component::{
    Sizable,
    button::{Button, ButtonVariants},
    text::TextView,
};
use harness::{
    base::store,
    chats::Core,
    schema::{Ask, Command, Item, News},
};
use serde_json::Value;
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::Arc,
    time::{Duration, Instant},
};

/// About how far the shown text is behind what has arrived.
const BEHIND: Duration = Duration::from_millis(220);
/// It is laid out again this often at most.
const STEP: Duration = Duration::from_millis(15);

/// An item ready to be drawn. A step carries its result.
enum Row {
    User {
        text: SharedString,
        sent: Option<SharedString>,
        files: Vec<PathBuf>,
    },
    Text(SharedString),
    Thought {
        id: String,
        text: SharedString,
    },
    Step {
        id: String,
        name: SharedString,
        short: SharedString,
        full: SharedString,
        result: Option<(SharedString, bool)>,
    },
    Note(SharedString, bool),
}

/// What goes on right now.
struct Live {
    /// In the time of the PC, as the chat has it.
    since: u64,
    took: Option<Duration>,
    /// What it thinks at the moment.
    thought: String,
    _tick: Task<()>,
}

pub struct Conversation {
    core: Arc<Core>,
    chat: Option<String>,
    /// Until everything so far has arrived, single items are part of what is still to come.
    here: bool,
    rows: Vec<Row>,
    /// What is being written: its finished blocks are the last rows, `typing` is the rest.
    blocks: usize,
    typing: Blocks,
    /// Arrived, but not shown yet: it comes in bursts and is shown evenly.
    ahead: String,
    /// The whole of it, once it has all arrived. It takes its place when the rest was shown.
    whole: Option<String>,
    /// When some of it was last shown.
    shown: Instant,
    /// The rows from this one on are new since then, and grow into the chat.
    new: (usize, Instant),
    /// Counts what was opened, so that nothing moves from one chat into the next.
    opened: usize,
    asks: Vec<Ask>,
    /// The last row while it works, and after that how long it took.
    live: Option<Live>,
    unfolded: HashSet<String>,
    list: ListState,
}

impl Conversation {
    pub fn new(core: Arc<Core>, cx: &App) -> Self {
        let list = ListState::new(0, ListAlignment::Top, px(400.));
        list.set_follow_mode(FollowMode::Tail);
        let (rows, blocks, typing, ahead, asks, unfolded) = Default::default();
        let (shown, opened) = (cx.background_executor().now(), 0);
        Conversation {
            core,
            chat: None,
            here: false,
            rows,
            blocks,
            typing,
            ahead,
            whole: None,
            shown,
            new: (0, shown),
            opened,
            asks,
            live: None,
            unfolded,
            list,
        }
    }

    pub fn open(&mut self, chat: Option<String>, cx: &mut Context<Self>) {
        if let Some(id) = &chat {
            self.core.tell(Command::Open(id.clone()));
        }
        (self.chat, self.here, self.live) = (chat, false, None);
        self.unfolded.clear();
        self.fill(vec![], String::new(), vec![]);
        cx.notify();
    }

    fn fill(&mut self, items: Vec<Item>, typing: String, asks: Vec<Ask>) {
        self.rows.clear();
        self.ahead.clear();
        self.whole = None;
        self.opened += 1;
        self.list.reset(0);
        (self.blocks, self.typing, self.asks) = (0, Blocks::default(), asks);
        items.into_iter().for_each(|i| self.put(i));
        self.write(&typing);
        self.new.0 = usize::MAX;
        self.list.reset(self.count());
        self.list.scroll_to_end();
    }

    pub fn got(&mut self, news: News, cx: &mut Context<Self>) {
        let mine = |id: &String| self.chat.as_ref() == Some(id);
        match news {
            News::Opened { chat, items, typing, asks } if mine(&chat) => {
                self.here = true;
                self.fill(items, typing, asks);
            }
            News::Item(id, item) if self.here && mine(&id) => {
                let sent = matches!(item, Item::User { .. });
                if let Some(l) = &mut self.live {
                    l.thought.clear();
                }
                match item {
                    Item::Text { text } if self.goes_on(&text) => self.finish_with(text, cx),
                    item => {
                        if matches!(item, Item::Text { .. }) {
                            self.ahead.clear(); // it is all in there
                        }
                        self.catch_up(cx);
                        self.tail(cx, |me| me.put(item));
                    }
                }
                if sent {
                    self.list.scroll_to_end();
                }
            }
            News::Asks(id, asks) if self.here && mine(&id) => {
                self.catch_up(cx);
                self.tail(cx, |me| me.asks = asks);
            }
            News::Thinks(id, text) if mine(&id) => {
                let Some(l) = &mut self.live else { return };
                l.thought.push_str(&text);
            }
            News::Delta(id, text) if self.here && mine(&id) => {
                if self.whole.is_some() {
                    self.catch_up(cx);
                }
                if self.ahead.is_empty() {
                    self.shown = cx.background_executor().now();
                }
                self.ahead.push_str(&text);
            }
            _ => return,
        }
        cx.notify();
    }

    /// The open chat works since then, or not any longer.
    pub fn works(&mut self, since: Option<u64>, cx: &mut Context<Self>) {
        let last = self.asks_end();
        match (&mut self.live, since) {
            (Some(l), Some(s)) if l.since == s && l.took.is_none() => return,
            (Some(l), None) if l.took.is_none() => {
                l.took = Some(Duration::from_millis(store::now().saturating_sub(l.since)));
                l._tick = Task::ready(());
            }
            (_, None) => return,
            (live, Some(since)) => {
                if live.is_none() {
                    self.list.splice(last..last, 1);
                }
                let tick = async move |me: WeakEntity<Self>, cx: &mut AsyncApp| {
                    while me.update(cx, |_, cx| cx.notify()).is_ok() {
                        cx.background_executor().timer(Duration::from_secs(1)).await;
                    }
                };
                *live = Some(Live { since, took: None, thought: String::new(), _tick: cx.spawn(tick) });
            }
        }
        cx.notify();
    }

    fn count(&self) -> usize {
        self.asks_end() + usize::from(self.live.is_some())
    }
    fn asks_end(&self) -> usize {
        self.texts_end() + self.asks.len()
    }
    /// Changes the conversation and tells the list what is different. Only rows that come or go are exchanged: the
    /// others stay the same to the list, so whoever reads in one of them keeps their place.
    fn tail(&mut self, cx: &App, change: impl FnOnce(&mut Self)) {
        // What is written now may take the place of what was shown of it.
        let kept = self.rows.len() - self.blocks;
        let (old, asked) = (self.texts_end(), self.asks.iter().map(|a| a.id.clone()).collect::<Vec<_>>());
        change(self);
        let now = self.texts_end();
        let same = old.min(now);
        self.list.splice(same..old, now - same);
        self.list.remeasure_items(kept.min(same)..same);
        // Answered ones go, the others stay in their order, new ones come last.
        let mut end = now;
        for id in &asked {
            if self.asks.iter().any(|a| a.id == *id) {
                end += 1;
            } else {
                self.list.splice(end..end + 1, 0);
            }
        }
        self.list.splice(end..end, self.asks_end() - end);
        let new = if now > same { same } else { end };
        self.new = (new, cx.background_executor().now());
    }
    /// The rows and what is being written; the questions come after it.
    fn texts_end(&self) -> usize {
        self.rows.len() + usize::from(!self.typing.rest.is_empty())
    }

    /// Shows a part of what is ahead: much of it when there is much, so that it never falls behind.
    fn reveal(&mut self, window: &mut Window, cx: &App) {
        if self.ahead.is_empty() {
            return;
        }
        let now = cx.background_executor().now();
        let since = now.duration_since(self.shown);
        if cx.reduce_motion() {
            return self.catch_up(cx);
        }
        if since >= STEP {
            let part = 1. - (-since.as_secs_f32() / BEHIND.as_secs_f32()).exp();
            let count = (self.ahead.chars().count() as f32 * part).ceil() as usize;
            let at = self.ahead.char_indices().nth(count).map_or(self.ahead.len(), |c| c.0);
            let rest = self.ahead.split_off(at);
            let text = std::mem::replace(&mut self.ahead, rest);
            self.shown = now;
            self.show(&text, cx);
        }
        if self.ahead.is_empty() {
            self.end_text(cx);
        } else {
            window.request_animation_frame();
        }
    }
    fn catch_up(&mut self, cx: &App) {
        let text = std::mem::take(&mut self.ahead);
        if !text.is_empty() {
            self.show(&text, cx);
        }
        self.end_text(cx);
    }
    /// Whether this is what is being written, or all of it at once.
    fn goes_on(&self, whole: &str) -> bool {
        self.whole.is_none() && self.written().is_some_and(|w| whole.starts_with(&w))
    }
    /// What is shown of the text that is being written.
    fn written(&self) -> Option<String> {
        let text = |r: &Row| if let Row::Text(t) = r { Some(t.to_string()) } else { None };
        let blocks = self.rows[self.rows.len() - self.blocks..].iter().map(text).collect::<Option<String>>()?;
        Some(blocks + &self.typing.rest)
    }
    /// It has all arrived. A short text comes at once: it is written out like any other.
    fn finish_with(&mut self, whole: String, cx: &mut Context<Self>) {
        if self.ahead.is_empty() {
            self.shown = cx.background_executor().now();
        }
        self.ahead = whole[self.written().map_or(0, |w| w.len())..].into();
        self.whole = Some(whole);
        if self.ahead.is_empty() || cx.reduce_motion() {
            self.catch_up(cx);
        }
    }
    fn end_text(&mut self, cx: &App) {
        if let Some(text) = self.whole.take() {
            self.tail(cx, |me| me.put(Item::Text { text }));
        }
    }
    fn show(&mut self, text: &str, cx: &App) {
        let rows = self.rows.len();
        if !self.typing.rest.is_empty() && self.typing.stays(text) {
            self.typing.rest.push_str(text);
            self.list.remeasure_items(rows..rows + 1);
        } else {
            self.tail(cx, |me| me.write(text));
        }
    }
    fn write(&mut self, text: &str) {
        let done = self.typing.push(text);
        self.blocks += done.len();
        self.rows.extend(done.into_iter().map(|b| Row::Text(b.into())));
    }

    fn put(&mut self, item: Item) {
        let row = match item {
            Item::User { text, sent, files } => {
                Row::User { text: text.into(), sent: sent.map(|s| format!("Sent as: {s}").into()), files }
            }
            Item::Text { text } => {
                // It takes the place of what was shown while it was written.
                self.rows.truncate(self.rows.len() - self.blocks);
                (self.blocks, self.typing) = (0, Blocks::default());
                self.rows.extend(Blocks::all(&text).into_iter().map(|b| Row::Text(b.into())));
                return;
            }
            Item::Note { text, error } => Row::Note(text.into(), error),
            Item::Thought { text } => {
                Row::Thought { id: format!("thought {}", self.rows.len()), text: text.trim().to_string().into() }
            }
            Item::Step { id, name, input } => {
                Row::Step { id, name: name.into(), short: short(&input), full: full(&input), result: None }
            }
            Item::Result { id, text, error } => {
                let step = |r: &Row| matches!(r, Row::Step { id: i, .. } if *i == id);
                let Some(at) = self.rows.iter().rposition(step) else { return };
                if let Row::Step { result, .. } = &mut self.rows[at] {
                    let text = if text.is_empty() { "(nothing)".into() } else { text };
                    *result = Some((text.into(), error));
                }
                if at < self.list.item_count() {
                    self.list.remeasure_items(at..at + 1);
                }
                return;
            }
        };
        // Not after the finished part of a text that is still being written: that is replaced when it is whole.
        self.rows.insert(self.rows.len() - self.blocks, row);
    }

    #[cfg(test)]
    pub fn texts(&self) -> Vec<String> {
        let text =
            |r: &Row| if let Row::User { text, .. } | Row::Text(text) = r { Some(text.to_string()) } else { None };
        self.rows.iter().filter_map(text).collect()
    }
    #[cfg(test)]
    pub fn shown(&self) -> &str {
        &self.typing.rest
    }
    #[cfg(test)]
    pub fn read_at(&self, item_ix: usize, offset_in_item: Pixels) {
        self.list.scroll_to(ListOffset { item_ix, offset_in_item });
    }
    #[cfg(test)]
    pub fn reads_at(&self) -> (usize, Pixels) {
        let top = self.list.logical_scroll_top();
        (top.item_ix, top.offset_in_item)
    }
    #[cfg(test)]
    pub fn thinks(&self) -> Option<String> {
        headline(&self.live.as_ref()?.thought).map(|s| s.to_string())
    }
    #[cfg(test)]
    pub fn is_here(&self) -> bool {
        self.here
    }
    fn is_writing(&self) -> bool {
        !self.typing.rest.is_empty() || !self.ahead.is_empty()
    }
    #[cfg(test)]
    pub fn is_typing(&self) -> bool {
        self.is_writing()
    }

    fn draw(&mut self, i: usize, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let look = Look::of(cx);
        let typing = usize::from(!self.typing.rest.is_empty());
        let mut id = ElementId::from(("row", i));
        let inside = if let Some(row) = self.rows.get(i) {
            self.draw_row(i, row, &look, window, cx)
        } else if i == self.rows.len() && typing == 1 {
            // Drawn like the finished text that will take its place, so nothing jumps when it does.
            markdown(("text", i), self.typing.rest.clone().into())
        } else if let Some(a) = self.asks.get(i - self.rows.len() - typing) {
            id = SharedString::from(a.id.clone()).into();
            self.draw_ask(i, a, &look, cx)
        } else if let Some(l) = &self.live {
            id = "live".into();
            self.draw_live(l, &look, window, cx)
        } else {
            div().into_any_element()
        };
        let new = i >= self.new.0 && cx.background_executor().now().duration_since(self.new.1) < motion::QUICK;
        let row = motion::grow(id, Edge::Top, column(inside)).enters(new);
        let last = i + 1 == self.count();
        let place = div().id(("opened", self.opened)).w_full().child(row);
        place.when(last, |d| d.debug_selector(|| "last-row".into())).into_any_element()
    }

    fn draw_row(&self, i: usize, r: &Row, look: &Look, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        match r {
            Row::User { text, sent, files } => {
                let mut shown = div().flex().flex_wrap().gap_2().mb_1();
                for (n, f) in files.iter().enumerate() {
                    shown = shown.child(thumb(("sent", n), f, look, window, cx));
                }
                let files = (!files.is_empty()).then_some(shown);
                let sent = sent.clone().map(|s| div().text_size(SMALL).text_color(look.dim).mt_1().child(s));
                let bubble = div().max_w(relative(0.88)).bg(look.card).rounded(px(12.)).px(px(14.)).py(px(10.));
                let bubble = bubble.children(files).child(text.clone()).children(sent);
                div().flex().justify_end().py_3().child(bubble).into_any_element()
            }
            Row::Text(t) => markdown(("text", i), t.clone()),
            Row::Note(t, bad) => {
                div().py_2().text_color(if *bad { look.bad } else { look.dim }).child(t.clone()).into_any_element()
            }
            Row::Thought { id, text } => {
                // It is written like a text, and its first line often is a headline.
                let first = text.lines().next().unwrap_or("").replace("**", "");
                let words = || div().text_color(look.dim).child(markdown(("thought", i), text.clone()));
                let title = div().text_color(look.dim).child("Thinking");
                self.draw_folded(i, id, title, first.into(), || words().into_any_element(), look, cx)
            }
            Row::Step { id, name, short, full, result } => {
                let bad = result.as_ref().is_some_and(|r| r.1);
                let title =
                    div().font_weight(FontWeight::BOLD).when(bad, |d| d.text_color(look.bad)).child(name.clone());
                let body = || {
                    let result = result.clone().map(|r| code_part(("result", i), r.0, look));
                    div().child(code_part(("input", i), full.clone(), look)).children(result).into_any_element()
                };
                self.draw_folded(i, id, title, short.clone(), body, look, cx)
            }
        }
    }

    /// One line that opens on a click.
    #[allow(clippy::too_many_arguments)]
    fn draw_folded(
        &self,
        i: usize,
        id: &str,
        title: Div,
        brief: SharedString,
        body: impl FnOnce() -> AnyElement,
        look: &Look,
        cx: &Context<Self>,
    ) -> AnyElement {
        let (open, key) = (self.unfolded.contains(id), id.to_string());
        let short = div().min_w_0().truncate().font_family(MONO).text_size(SMALL).text_color(look.dim);
        let head = row()
            .id(("step", i))
            .gap_2()
            .cursor_pointer()
            .overflow_hidden()
            .on_click(cx.listener(move |me, _, _, cx| {
                if !me.unfolded.remove(&key) {
                    me.unfolded.insert(key.clone());
                }
                me.list.remeasure_items(i..i + 1);
                cx.notify();
            }))
            .child(div().text_size(px(11.)).child(if open { "▼" } else { "▶" }))
            .child(title.flex_none())
            .child(short.child(brief));
        let body = open.then(|| motion::appear(("body", i), div().child(body())));
        let frame = div().my_1().border_1().border_color(look.line).bg(look.card).rounded(px(8.));
        frame.px_3().py(px(6.)).child(head).children(body).into_any_element()
    }

    fn draw_live(&self, l: &Live, look: &Look, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let line = row().h(px(32.)).gap_2().text_color(look.dim).text_size(SMALL).debug_selector(|| "live".into());
        if let Some(took) = l.took {
            return line.child(format!("Took {}", span(took))).into_any_element();
        }
        let running = |r: &Row| if let Row::Step { name, result: None, .. } = r { Some(name.clone()) } else { None };
        let (what, about) = if !self.asks.is_empty() {
            ("Waiting for you".into(), None)
        } else if self.is_writing() {
            ("Writing".into(), None)
        } else if let Some(name) = self.rows.last().and_then(running) {
            (SharedString::from(format!("Running {name}")), None)
        } else {
            ("Thinking".into(), headline(&l.thought))
        };
        let gone = Duration::from_millis(store::now().saturating_sub(l.since));
        // Up and down with the seconds: without a frame in between when nothing changes.
        let beat = motion::toward("beat", if gone.as_secs() % 2 == 0 { 1. } else { 0.35 }, window, cx);
        let dot = div().size(px(8.)).flex_none().rounded_full().bg(look.accent).opacity(beat);
        let about = about.map(|a| div().min_w_0().truncate().child(a));
        let time = div().flex_none().child(span(gone));
        line.child(dot)
            .child(div().flex_none().text_color(look.text).child(what))
            .children(about)
            .child(time)
            .into_any_element()
    }

    fn draw_ask(&self, i: usize, a: &Ask, look: &Look, cx: &Context<Self>) -> AnyElement {
        let answer = |yes: bool| {
            let ask = a.id.clone();
            cx.listener(move |me: &mut Self, _: &ClickEvent, _, _| {
                if let Some(chat) = me.chat.clone() {
                    me.core.tell(Command::Answer { chat, ask: ask.clone(), yes });
                }
            })
        };
        let buttons = row()
            .gap_2()
            .mt_3()
            .child(Button::new(("yes", i)).large().primary().label("Allow").on_click(answer(true)))
            .child(Button::new(("no", i)).large().label("No").on_click(answer(false)));
        let ask = card(look)
            .my_3()
            .border_color(look.accent)
            .child(div().font_weight(FontWeight::BOLD).child(format!("Allow {}?", a.name)))
            // Not in a part that scrolls: who gets to the buttons has gone past all of it.
            .child(code(full(&a.input), look).debug_selector(|| "asked".into()))
            .child(buttons);
        motion::appear(SharedString::from(a.id.clone()), ask).into_any_element()
    }
}

/// A long text in pieces, so that only what is on screen has to be laid out, and only the last piece again while it is
/// written. It is cut at empty lines, never inside a block of code.
#[derive(Default)]
struct Blocks {
    rest: String,
}
/// A piece is cut at the first chance after this many bytes.
const BLOCK: usize = 2000;

impl Blocks {
    /// Whether nothing can become finished with this.
    fn stays(&self, more: &str) -> bool {
        self.rest.len() + more.len() < BLOCK
    }
    /// The pieces that are finished now.
    fn push(&mut self, more: &str) -> Vec<String> {
        self.rest.push_str(more);
        let mut done = vec![];
        while let Some(at) = cut(&self.rest) {
            let rest = self.rest.split_off(at);
            done.push(std::mem::replace(&mut self.rest, rest));
        }
        done
    }
    fn all(text: &str) -> Vec<String> {
        let mut b = Blocks::default();
        let mut all = b.push(text);
        if !b.rest.trim().is_empty() || all.is_empty() {
            all.push(b.rest);
        }
        all
    }
}

fn cut(text: &str) -> Option<usize> {
    if text.len() < BLOCK {
        return None;
    }
    // The fence of the block of code it is in: only the same sign, at least as often, ends it.
    let (mut at, mut fence) = (0, None::<(char, usize)>);
    for line in text.split_inclusive('\n') {
        at += line.len();
        let bare = line.trim();
        let sign = bare.chars().next().filter(|s| "`~".contains(*s));
        let many = sign.map_or(0, |s| bare.chars().take_while(|c| *c == s).count());
        fence = match (fence, sign) {
            (None, Some(s)) if many >= 3 => Some((s, many)),
            (Some((s, n)), Some(now)) if s == now && many >= n && many == bare.len() => None,
            (f, _) => f,
        };
        if at >= BLOCK && fence.is_none() && line.trim().is_empty() && line.ends_with('\n') {
            return Some(at);
        }
    }
    None
}

impl Render for Conversation {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.reveal(window, cx);
        list(self.list.clone(), cx.processor(|me, i, window, cx| me.draw(i, window, cx))).size_full().py_4()
    }
}

fn markdown(id: impl Into<ElementId>, text: SharedString) -> AnyElement {
    div()
        .py_1()
        .child(TextView::markdown(id, text).selectable(true).on_link_click(|url, e, _, cx| {
            if e.standard_click() {
                follow(url, cx)
            }
        }))
        .into_any_element()
}

/// Only pages open. What a model writes could otherwise start a program on this PC, or reach for another one.
fn follow(url: &str, cx: &mut App) {
    let start = url.trim_start().to_lowercase();
    if ["https://", "http://", "mailto:"].iter().any(|s| start.starts_with(s)) {
        cx.open_url(url);
    }
}

/// The last thing it thought about: the last headline, or else the last line.
fn headline(thought: &str) -> Option<SharedString> {
    let bold = thought.rsplit("**").nth(usize::from(thought.matches("**").count() % 2 == 1) + 1);
    let bold = bold.filter(|_| thought.matches("**").count() > 1);
    let line = bold.or_else(|| thought.lines().rfind(|l| !l.trim().is_empty()))?;
    Some(line.trim().replace("**", "").into())
}
fn span(t: Duration) -> String {
    match t.as_secs() {
        s @ 0..60 => format!("{s} s"),
        s => format!("{} min {} s", s / 60, s % 60),
    }
}

fn show(v: &Value) -> String {
    v.as_str().map_or_else(|| serde_json::to_string_pretty(v).unwrap_or_default(), String::from)
}
fn full(input: &Value) -> SharedString {
    let lines =
        |o: &serde_json::Map<String, Value>| o.iter().map(|(k, v)| format!("{k}: {}", show(v))).collect::<Vec<_>>();
    input.as_object().map_or_else(|| show(input), |o| lines(o).join("\n")).into()
}
/// The one part of a step's input that says most, on one line.
fn short(input: &Value) -> SharedString {
    let known = ["command", "file_path", "pattern", "path", "url"].iter().find_map(|k| input[k].as_str());
    let text = known.map_or_else(|| input.to_string(), String::from);
    text.lines().next().unwrap_or("").chars().take(300).collect::<String>().into()
}

#[cfg(test)]
mod tests {
    use super::{Blocks, headline};
    use core::prelude::v1::test;

    #[test]
    fn the_last_headline() {
        let said = |t| headline(t).map(|s| s.to_string());
        assert_eq!(said(""), None);
        assert_eq!(said("First this.\nThen th").as_deref(), Some("Then th"));
        assert_eq!(said("**One**\n\nwords **Two**\n\nmore").as_deref(), Some("Two"));
        assert_eq!(said("**One**\n\n**Tw").as_deref(), Some("One"));
        assert_eq!(said("**On").as_deref(), Some("On"));
    }

    #[test]
    fn code_is_never_cut() {
        let code = format!("````md\n```\n{}````\n\n", "a line\n\n".repeat(600));
        let text = format!("{code}{}", "words\n\n".repeat(900));
        let all = Blocks::all(&text);
        assert_eq!(all.concat(), text);
        assert_eq!(all[0], code);
        assert!(all.len() > 2);
    }
}
