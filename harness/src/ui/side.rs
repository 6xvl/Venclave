//! The chats at the side: an inbox. What it means is in `schema/inbox.rs`; here it is drawn.
use super::{BAR, BIG, PLUGINS, Page, SIDE, Shell, title};
use crate::ui::{
    look::{Look, SMALL},
    parts::{age, badge, row},
};
use chrono::{DateTime, Datelike, Days, Local, NaiveTime};
use gpui::{prelude::*, *};
use gpui_component::{
    Icon, Sizable,
    button::{Button, ButtonVariants},
    input::Input,
    menu::{ContextMenuExt, DropdownMenu, PopupMenu, PopupMenuItem},
    v_virtual_list,
};
use gpui_kit_assets::IconName as Lucide;
use harness::{
    base::store,
    schema::{Chat, Command, Put, Shelf, Sign},
};
use std::{ops::Range, rc::Rc};

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Line {
    /// How many chats are under it.
    Head(Shelf, usize),
    /// The chat's place among all.
    Chat(usize),
    /// The inbox has nothing in it.
    Empty,
}
impl Line {
    fn high(self) -> f32 {
        match self {
            Line::Head(..) => 32.,
            Line::Chat(_) => 82.,
            Line::Empty => 40.,
        }
    }
}

fn name(shelf: Shelf) -> &'static str {
    match shelf {
        Shelf::Pinned => "Pinned",
        Shelf::Inbox => "Inbox",
        Shelf::Working => "Working",
        Shelf::Snoozed => "Snoozed",
        Shelf::Settled => "Settled",
    }
}

/// When a chat can come back, soonest first.
fn naps(now: DateTime<Local>) -> Vec<(&'static str, u64)> {
    let ms = |t: DateTime<Local>| t.timestamp_millis().max(0) as u64;
    let morning = |days: u64| {
        let nine = NaiveTime::from_hms_opt(9, 0, 0)?;
        (now + Days::new(days)).date_naive().and_time(nine).and_local_timezone(Local).earliest().map(ms)
    };
    let monday = 7 - u64::from(now.weekday().num_days_from_monday());
    let hour = 60 * 60 * 1000;
    let mut all = vec![("For an hour", ms(now) + hour), ("For 3 hours", ms(now) + 3 * hour)];
    all.extend(morning(1).map(|t| ("Until tomorrow, 9:00", t)));
    if monday > 1 {
        all.extend(morning(monday).map(|t| ("Until Monday, 9:00", t)));
    }
    all
}

/// "in 3h", or "in 2d".
fn left(until: u64, now: u64) -> String {
    match age(now, until.max(now) + 59_999).as_str() {
        "now" => "soon".into(),
        t => format!("in {t}"),
    }
}

impl Shell {
    /// The list as it is shown. With words to look for, everything that has them all in its title or folder.
    pub(super) fn lines(&self, cx: &App) -> Vec<Line> {
        let (words, now) = (self.find.read(cx).value().to_lowercase(), store::now());
        let words: Vec<_> = words.split_whitespace().collect();
        let fits = |c: &Chat| {
            let text = format!("{} {}", title(c), self.place(c)).to_lowercase();
            words.iter().all(|w| text.contains(w))
        };
        let found: Vec<(usize, Shelf)> =
            self.chats.iter().enumerate().filter(|(_, c)| fits(c)).map(|(i, c)| (i, c.shelf(now))).collect();
        let mut all = vec![];
        for shelf in Shelf::ALL {
            let mut here: Vec<usize> = found.iter().filter(|f| f.1 == shelf).map(|f| f.0).collect();
            match shelf {
                Shelf::Snoozed => here.sort_by_key(|i| self.chats[*i].inbox.snoozed),
                // By when it was sent.
                Shelf::Working => here.sort_by_key(|i| std::cmp::Reverse(self.chats[*i].updated)),
                _ => {}
            }
            let empty = here.is_empty();
            if empty && (shelf != Shelf::Inbox || !words.is_empty()) {
                continue;
            }
            all.push(Line::Head(shelf, here.len()));
            if empty {
                all.push(Line::Empty);
            } else if !self.closed.contains(&shelf) || !words.is_empty() {
                all.extend(here.into_iter().map(Line::Chat));
            }
        }
        all
    }
    pub(super) fn place(&self, c: &Chat) -> SharedString {
        if self.core.is_scratch(&c.cwd) { "No folder".into() } else { super::file_name(&c.cwd) }
    }

    /// Moves a chat. If it was open and is out of the way now, the next one opens.
    pub(super) fn put(&mut self, id: &str, what: Put, window: &mut Window, cx: &mut Context<Self>) {
        let away = matches!(what, Put::Settled(true)) || matches!(what, Put::Snoozed(t) if t != 0);
        let next = (away && self.chat().is_some_and(|c| c.id == id)).then(|| self.after(id));
        self.core.tell(Command::Put(id.into(), what));
        if let Some(next) = next {
            self.go(next, window, cx);
        }
    }
    /// The one below it in the inbox, else the one above, else a new chat.
    fn after(&self, id: &str) -> Option<String> {
        let now = store::now();
        let all: Vec<_> =
            self.chats.iter().filter(|c| c.id == id || c.shelf(now) == Shelf::Inbox).map(|c| &c.id).collect();
        let at = all.iter().position(|i| *i == id)?;
        all.get(at + 1).or(at.checked_sub(1).and_then(|i| all.get(i))).map(|i| i.to_string())
    }
    /// The open chat was looked at, if the window is the one in use.
    pub(super) fn notice(&self, window: &Window) {
        if let Some(c) = self.chat().filter(|c| c.is_new() && window.is_window_active()) {
            self.core.tell(Command::Put(c.id.clone(), Put::Seen));
        }
    }

    pub(super) fn draw_side(&self, look: &Look, cx: &Context<Self>) -> Div {
        let quiet = |icon: Lucide| Icon::new(icon).size(px(16.)).text_color(look.dim);
        let find = Input::new(&self.find).appearance(false).bordered(false).cleanable(true).aria_label("Search");
        let find = row().flex_1().min_w_0().pl(px(10.)).child(quiet(Lucide::Search)).child(find);
        let new = Button::new("new").ghost().tooltip("New chat").child(quiet(Lucide::SquarePen));
        let new = new.on_click(cx.listener(|me, _, window, cx| me.go(None, window, cx)));
        let tools = row().mx_2().mt_2().child(find).child(new);
        let plugins = row().gap_2().text_size(SMALL).text_color(look.dim).child(quiet(PLUGINS)).child("Plugins");
        let plugins = Button::new("show-plugins").ghost().child(plugins);
        let plugins = plugins.on_click(cx.listener(|me, _, window, cx| me.visit(Page::Plugins, window, cx)));
        let lines = self.lines(cx);
        let sizes = Rc::new(lines.iter().map(|l| size(px(SIDE), px(l.high()))).collect::<Vec<_>>());
        // Only those in sight are drawn.
        let chats = v_virtual_list(cx.entity(), "chats", sizes, move |me: &mut Self, part: Range<usize>, _, cx| {
            let look = Look::of(cx);
            part.filter_map(|i| lines.get(i)).map(|l| me.draw_line(*l, &look, cx)).collect::<Vec<_>>()
        });
        let chats = div().flex_1().min_h_0().mt_2().child(chats.size_full());
        let grip = div().h(BAR).flex_none().window_control_area(WindowControlArea::Drag);
        let side = div().w(px(SIDE)).flex_none().h_full().bg(look.side).border_r_1().border_color(look.line);
        side.flex().flex_col().child(grip).child(tools).child(chats).child(row().p_2().child(plugins))
    }

    fn draw_line(&self, line: Line, look: &Look, cx: &Context<Self>) -> AnyElement {
        let all = div().w_full().h(px(line.high())).px_2();
        match line {
            Line::Head(shelf, count) => all.child(self.draw_head(shelf, count, look, cx)).into_any_element(),
            Line::Empty => {
                let text = div().px(px(10.)).py_2().text_size(SMALL).text_color(look.dim);
                all.child(text.child("Nothing is waiting for you.")).into_any_element()
            }
            Line::Chat(i) => match self.chats.get(i) {
                Some(c) => all.pb_1().child(self.draw_entry(c, look, cx)).into_any_element(),
                None => all.into_any_element(),
            },
        }
    }
    fn draw_head(&self, shelf: Shelf, count: usize, look: &Look, cx: &Context<Self>) -> Stateful<Div> {
        let closed = self.closed.contains(&shelf);
        let arrow = Icon::new(if closed { Lucide::ChevronRight } else { Lucide::ChevronDown });
        let head = row().id(SharedString::from(name(shelf))).debug_selector(|| format!("shelf-{}", name(shelf)));
        let head = head.size_full().px(px(10.)).gap_1().cursor_pointer().text_size(SMALL).text_color(look.dim);
        let bright = look.text;
        let head = head.hover(move |s| s.text_color(bright)).on_click(cx.listener(move |me, _, _, cx| {
            if !me.closed.remove(&shelf) {
                me.closed.insert(shelf);
            }
            cx.notify();
        }));
        let head = head.child(div().font_weight(FontWeight::MEDIUM).child(name(shelf)));
        let count = (count > 0).then(|| div().opacity(0.7).child(count.to_string()));
        head.child(arrow.size(px(12.))).child(div().flex_1()).children(count)
    }

    fn draw_entry(&self, c: &Chat, look: &Look, cx: &Context<Self>) -> AnyElement {
        let (id, place, over, now) = (c.id.clone(), self.place(c), look.card, store::now());
        let here = self.chat().is_some_and(|o| o.id == c.id);
        let badge = (!self.core.is_scratch(&c.cwd)).then(|| badge(&place, look));
        let above = row().h(px(20.)).gap_2().children(badge).child(div().flex_1().min_w_0().truncate().child(place));
        let when = if c.inbox.snoozed != 0 { left(c.inbox.snoozed, now) } else { age(c.moved(), now) };
        // The buttons take the place of the time while the mouse is on the chat.
        let group = SharedString::from(format!("entry-{id}"));
        let when = div().flex_none().group_hover(group.clone(), |s| s.invisible()).child(when);
        let model = self.composer.read(cx).model_name(&c.on);
        let below = row().gap_2().child(div().flex_1().min_w_0().truncate().child(model));
        let sign = c.sign().map(|s| {
            let (text, color) = match s {
                Sign::Asks => ("Needs you", look.warn),
                Sign::Working => ("Working", look.dim),
                Sign::Failed => ("Failed", look.bad),
                Sign::Done => ("Completed", look.accent),
                Sign::Back => ("Back", look.accent),
            };
            let dot = div().size(px(6.)).rounded_full().bg(color);
            row().flex_none().gap(px(6.)).text_color(color).child(dot).child(text)
        });
        let entry = div().id(SharedString::from(format!("chat-{id}"))).group(group.clone()).relative();
        let entry = entry.h_full().px(px(10.)).py(px(8.)).rounded(px(8.)).cursor_pointer();
        let entry = entry.text_size(px(12.5)).text_color(look.dim).when(here, |d| d.bg(look.card));
        let name = div().text_size(BIG).text_color(look.text).font_weight(FontWeight::MEDIUM).truncate();
        // A click on them is none on the chat.
        let buttons = div().id("buttons").on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation());
        let buttons = buttons.on_click(|_, _, cx| cx.stop_propagation()).absolute().top(px(5.)).right(px(6.)).invisible().group_hover(group, |s| s.visible());
        let (open, selector) = (id.clone(), format!("chat-{id}"));
        let entry = entry
            .debug_selector(move || selector)
            .hover(move |s| s.bg(over))
            .on_click(cx.listener(move |me, _, window, cx| me.go(Some(open.clone()), window, cx)))
            .child(above.child(when))
            .child(name.child(title(c)))
            .child(below.children(sign))
            .child(buttons.child(self.draw_buttons(c, look, cx)));
        let (me, chat) = (cx.weak_entity(), c.clone());
        entry.context_menu(move |menu, _, _| menu_of(menu, &me, &chat)).into_any_element()
    }

    /// What is done most often with a chat: put away, and later.
    fn draw_buttons(&self, c: &Chat, look: &Look, cx: &Context<Self>) -> Div {
        let button = |id: &str, icon: Lucide, tip: &'static str| {
            let icon = Icon::new(icon).size(px(14.)).text_color(look.text);
            Button::new(SharedString::from(format!("{id}-{}", c.id))).ghost().xsmall().tooltip(tip).child(icon)
        };
        let act = |b: Button, what: Put| {
            let id = c.id.clone();
            b.on_click(cx.listener(move |me, _, window, cx| me.put(&id, what, window, cx)))
        };
        let away = c.inbox.snoozed != 0 || c.shelf(store::now()) == Shelf::Settled;
        let all = row().gap(px(2.)).rounded(px(6.)).bg(look.card);
        if away {
            let what = if c.inbox.snoozed != 0 { Put::Snoozed(0) } else { Put::Settled(false) };
            let id = format!("back-{}", c.id);
            let back = act(button("back", Lucide::Undo2, "Back to the inbox"), what);
            return all.child(div().debug_selector(move || id).child(back));
        }
        let (me, id) = (cx.weak_entity(), c.id.clone());
        let later = button("later", Lucide::Clock, "Snooze").dropdown_menu(move |menu, _, _| snooze(menu, &me, &id));
        let done = (!c.working).then(|| {
            let id = format!("done-{}", c.id);
            let done = act(button("done", Lucide::Check, "Settle"), Put::Settled(true));
            div().debug_selector(move || id).child(done)
        });
        all.child(later).children(done)
    }
}

fn item(text: &'static str, me: &WeakEntity<Shell>, id: &str, what: Put) -> PopupMenuItem {
    let (me, id) = (me.clone(), id.to_string());
    PopupMenuItem::new(text).on_click(move |_, window, cx| {
        let _ = me.update(cx, |me, cx| me.put(&id, what, window, cx));
    })
}
fn snooze(menu: PopupMenu, me: &WeakEntity<Shell>, id: &str) -> PopupMenu {
    naps(Local::now()).into_iter().fold(menu, |menu, (text, until)| menu.item(item(text, me, id, Put::Snoozed(until))))
}
/// Everything that can be done with a chat, on a right click.
fn menu_of(menu: PopupMenu, me: &WeakEntity<Shell>, c: &Chat) -> PopupMenu {
    let pin = if c.inbox.pinned { "Unpin" } else { "Pin" };
    let menu = menu.item(item(pin, me, &c.id, Put::Pinned(!c.inbox.pinned)));
    if c.inbox.snoozed != 0 {
        return menu.item(item("Back to the inbox", me, &c.id, Put::Snoozed(0)));
    }
    if c.shelf(store::now()) == Shelf::Settled {
        return menu.item(item("Back to the inbox", me, &c.id, Put::Settled(false)));
    }
    let menu = if c.working { menu } else { menu.item(item("Settle", me, &c.id, Put::Settled(true))) };
    snooze(menu.separator().label("Snooze"), me, &c.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use core::prelude::v1::test;

    #[test]
    fn a_snooze_ends_in_the_morning() {
        // A Friday, and a Sunday, on which tomorrow is Monday already.
        let friday = naps(Local.with_ymd_and_hms(2026, 12, 25, 22, 0, 0).unwrap());
        assert_eq!(friday.len(), 4);
        let monday = Local.timestamp_millis_opt(friday[3].1 as i64).unwrap();
        assert_eq!(monday, Local.with_ymd_and_hms(2026, 12, 28, 9, 0, 0).unwrap());
        assert_eq!(naps(Local.with_ymd_and_hms(2026, 12, 27, 8, 0, 0).unwrap()).len(), 3);
        assert_eq!((left(1000, 1000), left(3_600_000, 0)), ("soon".into(), "in 1h".into()));
    }
}
