//! The real window without a screen: typed into, clicked and looked at. The engine only pretends.
use super::*;
use futures::channel::mpsc::unbounded;
// Else gpui's own `test` would be meant everywhere.
use core::prelude::v1::test;
use harness::{chats::Setup, schema::Item};
use std::{fs, path::PathBuf, time::Instant};

#[path = "../../tests/pretend/mod.rs"]
mod pretend;

struct Desk {
    home: PathBuf,
    core: Arc<Core>,
    shell: Entity<Shell>,
}
impl Drop for Desk {
    fn drop(&mut self) {
        self.core.close();
        let _ = fs::remove_dir_all(&self.home);
    }
}

fn open<'a>(name: &str, cx: &'a mut TestAppContext) -> (Desk, &'a mut VisualTestContext) {
    cx.executor().allow_parking();
    let home = std::env::temp_dir().join(format!("venclave-window-{}-{name}", std::process::id()));
    fs::create_dir_all(&home).unwrap();
    let seed = json_chat();
    fs::write(home.join("threads.json"), seed).unwrap();
    let (tx, news) = unbounded();
    let out = Arc::new(move |n| drop(tx.unbounded_send(n)));
    let engines: Vec<Arc<dyn harness::engines::Engine>> = vec![Arc::new(pretend::Pretend)];
    let setup = Setup { engines: Some(engines), ..Setup::new(&home, home.join("none"), out) };
    let core = Arc::new(Core::open(setup).unwrap());
    cx.update(gpui_component::init);
    let (mut shell, c) = (None, core.clone());
    let (_, cx) = cx.add_window_view(|window, cx| {
        let s = cx.new(|cx| Shell::new(c, news, window, cx));
        shell = Some(s.clone());
        gpui_component::Root::new(s, window, cx)
    });
    let desk = Desk { home, core, shell: shell.unwrap() };
    wait(&desk, cx, "the engines", |s, cx| s.composer.read(cx).knows_engines());
    wait(&desk, cx, "the start page", |s, _| s.page == Page::Start);
    enter(cx);
    assert!(desk.shell.read_with(cx, |s, _| s.page == Page::Chat(None)));
    (desk, cx)
}
/// Pressed and let go.
fn enter(cx: &mut VisualTestContext) {
    let keystroke = Keystroke::parse("enter").unwrap();
    cx.simulate_event(KeyDownEvent { keystroke: keystroke.clone(), is_held: false, prefer_character_input: false });
    cx.simulate_event(KeyUpEvent { keystroke });
}
/// So that a new chat runs on the pretend engine: it takes over from the last one.
fn json_chat() -> String {
    r#"[{"id":"old","title":"Old","cwd":"C:\\","engine":"pretend","model":"one","session":null,"updated":1}]"#.into()
}

fn wait(d: &Desk, cx: &mut VisualTestContext, what: &str, f: impl Fn(&Shell, &App) -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    loop {
        cx.run_until_parked();
        if d.shell.read_with(cx, |s, cx| f(s, cx)) {
            return;
        }
        assert!(Instant::now() < end, "waited too long for {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}
fn typed(d: &Desk, cx: &mut VisualTestContext) -> String {
    d.shell.read_with(cx, |s, cx| s.composer.read(cx).typed(cx))
}
fn height(cx: &mut VisualTestContext) -> f32 {
    cx.update(|window, _| window.refresh());
    cx.run_until_parked();
    cx.debug_bounds("composer").unwrap().size.height.into()
}
fn pass(cx: &mut VisualTestContext, ms: u64) {
    cx.executor().advance_clock(Duration::from_millis(ms));
}

#[gpui::test]
fn typing_and_enter_send(cx: &mut TestAppContext) {
    let (d, cx) = open("send", cx);
    cx.simulate_input("look at this");
    assert_eq!(typed(&d, cx), "look at this");
    cx.simulate_keystrokes("enter");
    assert_eq!(typed(&d, cx), "");
    wait(&d, cx, "the answer", |s, cx| s.conversation.read(cx).texts() == ["look at this", "answer to look at this"]);
    wait(&d, cx, "the end", |s, _| s.chat().is_some_and(|c| !c.working));
    // Deleted, it makes room for a new one.
    d.core.tell(Command::Remove(d.shell.read_with(cx, |s, _| s.chat().unwrap().id.clone())));
    wait(&d, cx, "a new chat", |s, _| s.page == Page::Chat(None));
    // What can't go out comes back.
    let (cwd, on) = (Some(d.home.join("missing")), pretend::choice());
    d.core.tell(Command::Send { chat: None, cwd, on, message: "lost?".into() });
    wait(&d, cx, "the message", |s, cx| s.composer.read(cx).typed(cx) == "lost?" && s.toast.is_some());
}

type Frame = (Bounds<Pixels>, Bounds<Pixels>);
/// The frame of the box and the text in it, picture by picture, 20 ms apart.
fn way(cx: &mut VisualTestContext) -> Vec<Frame> {
    let look = |cx: &mut VisualTestContext| {
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        (cx.debug_bounds("box").unwrap(), cx.debug_bounds("box-text").unwrap())
    };
    let mut all = vec![look(cx)];
    for _ in 0..14 {
        pass(cx, 20);
        all.push(look(cx));
    }
    all
}
/// It goes from one height to the other in many steps, never back, and its lower edge never moves.
fn smooth(all: &[Frame], up: bool) {
    let highs: Vec<f32> = all.iter().map(|f| f.0.size.height.into()).collect();
    let bottom = all[0].0.bottom();
    assert!(all.iter().all(|f| (f.0.bottom() - bottom).abs() < px(0.6)), "the lower edge moved: {all:?}");
    assert!(if up { highs.is_sorted() } else { highs.is_sorted_by(|a, b| a >= b) }, "{highs:?}");
    let far = (highs[0] - highs[14]).abs();
    let most = highs.windows(2).map(|w| (w[0] - w[1]).abs()).fold(0., f32::max);
    assert!(far > 15. && most < far * 0.45, "it jumps: {highs:?}");
    assert!(all.iter().all(|f| f.1.size.width > f.0.size.width * 0.75), "no room for the text: {all:?}");
}

#[gpui::test]
fn the_box_grows_and_shrinks_smoothly(cx: &mut TestAppContext) {
    let (d, cx) = open("grow", cx);
    // One line high only once a chat is there.
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some("old".into()), window, cx)));
    way(cx);
    let low = height(cx);
    let file = d.home.join("notes.txt");
    fs::write(&file, "x").unwrap();
    let composer = d.shell.read_with(cx, |s, _| s.composer.clone());
    // A picture comes, and is taken away again.
    composer.update(cx, |c, cx| c.attach(vec![file.clone()], cx));
    let up = way(cx);
    smooth(&up, true);
    composer.update(cx, |c, cx| c.drop_files(cx));
    let down = way(cx);
    smooth(&down, false);
    assert!((height(cx) - low).abs() < 1.);
    // The text goes along instead of jumping.
    for all in [&up, &down] {
        let most = all.windows(2).map(|w| (w[0].1.top() - w[1].1.top()).abs()).fold(px(0.), Pixels::max);
        let far = (all[0].1.top() - all[14].1.top()).abs();
        assert!(far > px(20.) && most < far * 0.45, "the text jumps: {all:?}");
    }
    // Sent, and lines typed.
    composer.update(cx, |c, cx| c.attach(vec![file], cx));
    way(cx);
    cx.simulate_input("go");
    cx.simulate_keystrokes("enter");
    smooth(&way(cx), false);
    cx.simulate_input("one");
    cx.simulate_keystrokes("shift-enter shift-enter");
    smooth(&way(cx), true);
}

/// The newest text stays right above the box while that grows, and while an answer comes in.
#[gpui::test]
fn the_chat_holds_on_to_the_box(cx: &mut TestAppContext) {
    let (d, cx) = open("hold", cx);
    let news = |cx: &mut VisualTestContext, n: News| {
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.got(n, window, cx)));
        cx.run_until_parked();
    };
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some("old".into()), window, cx)));
    wait(&d, cx, "the chat", |s, cx| s.conversation.read(cx).is_here());
    news(cx, News::Item("old".into(), Item::Text { text: "A line.\n\n".repeat(60) }));
    way(cx);
    let gap = |cx: &mut VisualTestContext| -> f32 {
        (cx.debug_bounds("box").unwrap().top() - cx.debug_bounds("last-row").unwrap().bottom()).into()
    };
    let still = gap(cx);
    let file = d.home.join("notes.txt");
    fs::write(&file, "x").unwrap();
    let composer = d.shell.read_with(cx, |s, _| s.composer.clone());
    for on in [true, false] {
        composer.update(cx, |c, cx| if on { c.attach(vec![file.clone()], cx) } else { c.drop_files(cx) });
        for _ in 0..14 {
            cx.update(|window, _| window.refresh());
            cx.run_until_parked();
            assert!((gap(cx) - still).abs() < 1., "{still} {}", gap(cx));
            pass(cx, 20);
        }
    }
    // A burst of text: shown bit by bit, and what is above moves up evenly.
    let row = |cx: &mut VisualTestContext| -> f32 { cx.debug_bounds("last-row").unwrap().size.height.into() };
    news(cx, News::Delta("old".into(), "Another line.\n\n".repeat(12)));
    let (mut highs, mut shown) = (vec![], vec![]);
    for _ in 0..60 {
        pass(cx, 16);
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        highs.push(row(cx));
        shown.push(d.shell.read_with(cx, |s, cx| s.conversation.read(cx).shown().len()));
        assert!((gap(cx) - still).abs() < 1., "{still} {}", gap(cx));
    }
    // From the row that was the last one until now to the one that is written.
    let highs = &highs[highs.iter().position(|h| *h < 100.).unwrap()..];
    let most = highs.windows(2).map(|w| w[1] - w[0]).fold(0., f32::max);
    assert!(highs.is_sorted() && most < highs.last().unwrap() * 0.25, "{highs:?}");
    assert!(shown.iter().filter(|n| **n > 0 && **n < 180).count() > 8, "{shown:?}");
    assert_eq!(*shown.last().unwrap(), 180);
}

#[gpui::test]
fn back_and_forward(cx: &mut TestAppContext) {
    let (d, cx) = open("back", cx);
    let shell = d.shell.clone();
    let mut act = |f: &dyn Fn(&mut Shell, &mut Window, &mut Context<Shell>)| {
        cx.update(|window, cx| shell.update(cx, |s, cx| f(s, window, cx)));
        cx.run_until_parked();
        shell.read_with(cx, |s, _| s.page.clone())
    };
    let old = Page::Chat(Some("old".into()));
    act(&|s, w, cx| s.go(Some("old".into()), w, cx));
    act(&|s, w, cx| s.visit(Page::Plugins, w, cx));
    assert!(act(&|s, w, cx| s.step(true, w, cx)) == old);
    assert!(act(&|s, w, cx| s.step(true, w, cx)) == Page::Chat(None));
    assert!(act(&|s, w, cx| s.step(true, w, cx)) == Page::Start);
    assert!(act(&|s, w, cx| s.step(true, w, cx)) == Page::Start);
    assert!(act(&|s, w, cx| s.step(false, w, cx)) == Page::Chat(None));
    assert!(act(&|s, w, cx| s.step(false, w, cx)) == old);
    // A chat that is gone is passed over.
    act(&|s, w, cx| s.step(true, w, cx));
    act(&|s, _, _| s.chats.clear());
    assert!(act(&|s, w, cx| s.step(false, w, cx)) == Page::Plugins);
}

#[gpui::test]
fn stopping_gives_waiting_messages_back(cx: &mut TestAppContext) {
    let (d, cx) = open("stop", cx);
    for text in ["long one", "second"] {
        cx.simulate_input(text);
        cx.simulate_keystrokes("enter");
        wait(&d, cx, "work", |s, _| s.chat().is_some_and(|c| c.working));
    }
    wait(&d, cx, "the queue", |s, _| s.chat().is_some_and(|c| c.unsent.len() == 1));
    wait(&d, cx, "some text", |s, cx| s.conversation.read(cx).is_typing());
    d.core.tell(Command::Stop(d.shell.read_with(cx, |s, _| s.chat().unwrap().id.clone())));
    wait(&d, cx, "the stop", |s, _| s.chat().is_some_and(|c| !c.working && c.unsent.is_empty()));
    assert_eq!(typed(&d, cx), "second");
    // What was written until then stays.
    d.shell.read_with(cx, |s, cx| {
        let texts = s.conversation.read(cx).texts();
        assert!(texts[1].starts_with("w0") && !texts[1].contains("late"), "{texts:?}");
    });
}

/// Jumping between chats while one is being written must neither lose nor repeat anything.
#[gpui::test]
fn switching_while_it_writes(cx: &mut TestAppContext) {
    let (d, cx) = open("switch", cx);
    cx.simulate_input("first long");
    cx.simulate_keystrokes("enter");
    wait(&d, cx, "the chat", |s, _| s.chat().is_some());
    let id = d.shell.read_with(cx, |s, _| s.chat().unwrap().id.clone());
    for n in 0..60 {
        let send = |t: String| Command::Send {
            chat: Some(id.clone()),
            cwd: None,
            on: pretend::choice(),
            message: t.as_str().into(),
        };
        if n % 6 == 0 {
            d.core.tell(send(format!("quick {n}")));
        }
        if n == 20 {
            d.core.tell(send("last".into()));
        }
        let to = if n % 2 == 0 { "old".to_string() } else { id.clone() };
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some(to), window, cx)));
        std::thread::sleep(Duration::from_millis(n % 7));
        cx.run_until_parked();
    }
    wait(&d, cx, "the end", |s, _| s.chat().is_some_and(|c| !c.working && c.unsent.is_empty()));
    let shown = d.shell.read_with(cx, |s, cx| s.conversation.read(cx).texts());
    let file = fs::read_to_string(d.home.join("threads").join(format!("{id}.jsonl"))).unwrap();
    let items = file.lines().filter_map(|l| serde_json::from_str::<Item>(l).ok());
    let saved: Vec<String> = items
        .filter_map(|i| if let Item::User { text, .. } | Item::Text { text } = i { Some(text) } else { None })
        .collect();
    assert_eq!(shown, saved);
    assert_eq!(saved.len(), 2 * 12);
}

#[gpui::test]
fn what_was_written_stays_with_its_chat(cx: &mut TestAppContext) {
    let (d, cx) = open("drafts", cx);
    let go = |cx: &mut VisualTestContext, to: Option<&str>| {
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(to.map(String::from), window, cx)));
        cx.run_until_parked();
    };
    cx.simulate_input("for a new one");
    go(cx, Some("old"));
    assert_eq!(typed(&d, cx), "");
    cx.simulate_input("for the old one");
    // One comes back to a chat that isn't open.
    let (cwd, on) = (Some(d.home.join("missing")), pretend::choice());
    d.core.tell(Command::Send { chat: None, cwd, on, message: "returned".into() });
    wait(&d, cx, "the message", |s, _| s.toast.is_some());
    go(cx, None);
    assert_eq!(typed(&d, cx), "returned\nfor a new one");
    go(cx, Some("old"));
    assert_eq!(typed(&d, cx), "for the old one");
}

#[gpui::test]
fn a_new_chat_never_begins_without_questions(cx: &mut TestAppContext) {
    let (d, cx) = open("bypass", cx);
    d.core.tell(Command::Remove("old".into()));
    wait(&d, cx, "no chats", |s, _| s.chats.is_empty());
    d.shell.update(cx, |s, cx| s.composer.update(cx, |c, cx| c.bypass(cx)));
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(None, window, cx)));
    assert!(d.shell.read_with(cx, |s, cx| s.composer.read(cx).mode() == harness::schema::Mode::Ask));
}

/// A long answer, arriving in small pieces, must not get slower and slower to show.
#[gpui::test]
fn long_answers_stay_quick(cx: &mut TestAppContext) {
    let (d, cx) = open("long", cx);
    cx.update(|_, cx| cx.set_reduce_motion(true)); // all that arrives is shown at once
    let id = "old".to_string();
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some(id.clone()), window, cx)));
    wait(&d, cx, "the chat", |s, cx| s.conversation.read(cx).is_here());
    let part = "Some **words** with `code`, and more of them to fill a line.\n\n";
    let mut times = vec![];
    for n in [1450].into_iter().chain([1; 50]) {
        let news = News::Delta(id.clone(), part.repeat(n));
        let since = Instant::now();
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.got(news, window, cx)));
        cx.run_until_parked();
        times.push(since.elapsed());
    }
    times.remove(0);
    times.sort();
    // Drawn by a build without any optimization.
    assert!(times[25] < Duration::from_millis(60), "a piece takes {:?}, at most {:?}", times[25], times[49]);
    let whole = part.repeat(1500);
    let shown = d.shell.read_with(cx, |s, cx| s.conversation.read(cx).texts().concat());
    assert!(whole.starts_with(&shown) && shown.len() + 3000 > whole.len());
}

/// A new chat goes on like the last one, whichever news comes first.
#[gpui::test]
fn plugins_may_be_known_before_the_chats(cx: &mut TestAppContext) {
    cx.update(gpui_component::init);
    let home = std::env::temp_dir().join(format!("venclave-window-{}-order", std::process::id()));
    let core = Arc::new(Core::open(Setup::new(&home, home.join("none"), Arc::new(|_| {}))).unwrap());
    let ((tx, news), mut shell, c) = (unbounded(), None, core.clone());
    let (_, cx) = cx.add_window_view(|window, cx| {
        let s = cx.new(|cx| Shell::new(c, news, window, cx));
        shell = Some(s.clone());
        gpui_component::Root::new(s, window, cx)
    });
    let d = Desk { home, core, shell: shell.unwrap() };
    tx.unbounded_send(News::Plugins(vec![], Theme::default())).unwrap();
    cx.run_until_parked();
    tx.unbounded_send(News::Chats(serde_json::from_str(&json_chat()).unwrap())).unwrap();
    cx.run_until_parked();
    assert_eq!(d.shell.read_with(cx, |s, cx| s.composer.read(cx).engine()), "pretend");
}

/// Nobody should allow what they didn't see.
#[gpui::test]
fn an_ask_shows_all_of_a_long_command(cx: &mut TestAppContext) {
    let (d, cx) = open("ask", cx);
    cx.simulate_resize(size(px(720.), px(420.)));
    let go = |cx: &mut VisualTestContext| {
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some("old".into()), window, cx)))
    };
    go(cx);
    wait(&d, cx, "the chat", |s, cx| s.conversation.read(cx).is_here());
    let mut high = |lines: usize| -> f32 {
        let input =
            serde_json::json!({"command": "echo a rather long line of a script that wraps in here\n".repeat(lines)});
        let ask =
            serde_json::from_value(serde_json::json!({"id": format!("a{lines}"), "name": "Bash", "input": input}));
        let news = News::Asks("old".into(), vec![ask.unwrap()]);
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.got(news, window, cx)));
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        cx.debug_bounds("asked").unwrap().size.height.into()
    };
    let (some, more) = (high(20), high(80));
    assert!(more > 3.5 * some, "{some} {more}");
}

#[gpui::test]
fn the_bar_fits_the_smallest_window(cx: &mut TestAppContext) {
    let (d, cx) = open("bar", cx);
    cx.update(|window, cx| {
        d.shell.update(cx, |s, cx| {
            s.go(Some("old".into()), window, cx);
            s.chats[0].title = "a long title ".repeat(20);
            s.chats[0].cwd = PathBuf::from(format!("C:\\{}", "folder".repeat(20)));
        })
    });
    cx.simulate_resize(size(px(720.), px(420.)));
    for narrow in [false, true] {
        d.shell.update(cx, |s, cx| {
            s.narrow = narrow;
            cx.notify();
        });
        for (sure, last) in [(false, "more"), (true, "delete")] {
            d.shell.update(cx, |s, cx| {
                s.deleting = sure;
                cx.notify();
            });
            way(cx);
            let right = cx.debug_bounds(last).unwrap().right();
            assert!(right > px(480.) && right < px(584.), "{last} {right:?}"); // the window's three buttons come after it
            assert_eq!(cx.debug_bounds("more").is_some(), !sure, "the menu is where the answer is");
        }
    }
}

#[gpui::test]
fn the_text_stays_in_the_box_when_the_side_moves(cx: &mut TestAppContext) {
    let (d, cx) = open("side", cx);
    for narrow in [true, false] {
        d.shell.update(cx, |s, cx| {
            s.narrow = narrow;
            cx.notify();
        });
        let all = way(cx);
        assert!(all.iter().any(|f| f.0.left() != all[0].0.left()), "nothing moved");
        let inset: Vec<Pixels> = all.iter().map(|f| f.1.left() - f.0.left()).collect();
        assert!(inset.iter().all(|x| (*x - inset[0]).abs() < px(1.)), "{inset:?}");
    }
}

/// Who reads further up is not moved by what arrives at the end.
#[gpui::test]
fn reading_is_not_disturbed(cx: &mut TestAppContext) {
    let (d, cx) = open("read", cx);
    let news = |cx: &mut VisualTestContext, n: News| {
        cx.update(|window, cx| d.shell.update(cx, |s, cx| s.got(n, window, cx)));
        way(cx);
    };
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some("old".into()), window, cx)));
    wait(&d, cx, "the chat", |s, cx| s.conversation.read(cx).is_here());
    let read = |cx: &mut VisualTestContext, row: usize| {
        d.shell.update(cx, |s, cx| s.conversation.update(cx, |c, _| c.read_at(row, px(300.))));
        way(cx);
    };
    let at = |cx: &mut VisualTestContext| d.shell.read_with(cx, |s, cx| s.conversation.read(cx).reads_at());
    // In the text that is being written, one long block of code.
    news(cx, News::Delta("old".into(), format!("```\n{}", "a line of code\n".repeat(300))));
    read(cx, 0);
    for _ in 0..3 {
        news(cx, News::Delta("old".into(), "one more line\n".into()));
        assert_eq!(at(cx), (0, px(300.)));
    }
    // It is finished, and a question comes; then in the question, while a note arrives.
    let text = format!("```\n{}```", "a line of code\n".repeat(303));
    news(cx, News::Item("old".into(), Item::Text { text }));
    assert_eq!(at(cx), (0, px(300.)));
    let input = serde_json::json!({"command": "echo a line\n".repeat(200)});
    let ask = serde_json::from_value(serde_json::json!({"id": "a", "name": "Bash", "input": input})).unwrap();
    news(cx, News::Asks("old".into(), vec![ask]));
    assert_eq!(at(cx), (0, px(300.)));
    read(cx, 1);
    news(cx, News::Item("old".into(), Item::Note { text: "a note".into(), error: false }));
    assert_eq!(at(cx), (2, px(300.)));
    // The first of two questions is answered while the second is read.
    let ask = |id: &str| -> harness::schema::Ask {
        let input = serde_json::json!({"command": "echo a line\n".repeat(200)});
        serde_json::from_value(serde_json::json!({"id": id, "name": "Bash", "input": input})).unwrap()
    };
    news(cx, News::Asks("old".into(), vec![ask("a"), ask("b")]));
    read(cx, 3);
    news(cx, News::Asks("old".into(), vec![ask("b"), ask("c")]));
    assert_eq!(at(cx), (2, px(300.)));
}

/// A held key goes on repeating; what waits in the message box must not be sent by it.
#[gpui::test]
fn a_held_enter_sends_nothing(cx: &mut TestAppContext) {
    let (d, cx) = open("held", cx);
    cx.simulate_input("not finished");
    cx.update(|window, cx| d.shell.update(cx, |s, cx| s.visit(Page::Start, window, cx)));
    cx.run_until_parked();
    let keystroke = Keystroke::parse("enter").unwrap();
    for is_held in [false, true, true, true] {
        cx.simulate_event(KeyDownEvent { keystroke: keystroke.clone(), is_held, prefer_character_input: false });
        cx.run_until_parked();
    }
    cx.simulate_event(KeyUpEvent { keystroke });
    cx.run_until_parked();
    assert!(d.shell.read_with(cx, |s, _| s.page == Page::Chat(None)));
    assert_eq!(typed(&d, cx), "not finished");
}

#[test]
fn the_start_page_comes_after_a_break() {
    let chat = |ago: u64| {
        let mut all: Vec<Chat> = serde_json::from_str(&json_chat()).unwrap();
        all[0].updated = harness::base::store::now() - ago;
        all.remove(0)
    };
    assert!(start::wanted(None));
    assert!(start::wanted(Some(&chat(7 * 60 * 60 * 1000))));
    assert!(!start::wanted(Some(&chat(60 * 1000))));
}

#[gpui::test]
fn a_picture_opens_large_and_closes(cx: &mut TestAppContext) {
    let (_d, cx) = open("large", cx);
    let file = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../assets/venclave.png"));
    cx.update(|_, cx| Large::open(file, cx));
    cx.run_until_parked();
    assert!(cx.debug_bounds("large").is_some());
    cx.simulate_keystrokes("escape");
    cx.update(|window, _| window.refresh());
    cx.run_until_parked();
    assert!(cx.debug_bounds("large").is_none());
}

#[gpui::test]
fn it_shows_that_it_works_and_writes_short_answers_out(cx: &mut TestAppContext) {
    let (d, cx) = open("live", cx);
    d.shell.update_in(cx, |s, window, cx| s.go(Some("old".into()), window, cx));
    wait(&d, cx, "the chat", |s, cx| s.conversation.read(cx).is_here());
    let news = |cx: &mut VisualTestContext, n: News| {
        d.shell.update_in(cx, |s, window, cx| s.got(n, window, cx));
        cx.run_until_parked();
    };
    let live = |cx: &mut VisualTestContext| {
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        cx.debug_bounds("live").is_some()
    };
    assert!(!live(cx));
    let chat = |working| {
        let mut c = d.shell.read_with(cx, |s, _| s.chats[0].clone());
        (c.working, c.updated) = (working, 5);
        News::Chats(vec![c])
    };
    let (at_work, done) = (chat(true), chat(false));
    news(cx, at_work);
    assert!(live(cx));
    news(cx, News::Thinks("old".into(), "**Looking around**".into()));
    assert_eq!(d.shell.read_with(cx, |s, cx| s.conversation.read(cx).thinks()), Some("Looking around".into()));
    // All of it at once, without a word before: it still isn't there at once, but soon.
    let text = "I will look at the folder first, then write the file and try it.".to_string();
    news(cx, News::Item("old".into(), Item::Text { text: text.clone() }));
    let shown = |cx: &mut VisualTestContext| d.shell.read_with(cx, |s, cx| s.conversation.read(cx).shown().to_string());
    cx.executor().advance_clock(Duration::from_millis(40));
    cx.update(|window, _| window.refresh());
    cx.run_until_parked();
    let part = shown(cx);
    assert!(part.len() < text.len() && text.starts_with(&part), "{part}");
    assert!(d.shell.read_with(cx, |s, cx| s.conversation.read(cx).is_typing()));
    // A step comes before it is written out: nothing is lost and the order stays.
    let step = Item::Step { id: "s".into(), name: "Bash".into(), input: serde_json::json!({"command": "x"}) };
    news(cx, News::Item("old".into(), step));
    assert_eq!(d.shell.read_with(cx, |s, cx| s.conversation.read(cx).texts()), [text]);
    assert!(!d.shell.read_with(cx, |s, cx| s.conversation.read(cx).is_typing()));
    // The same in the middle of a long one, of which a part is finished already.
    let long = "A line of it.\n\n".repeat(400);
    news(cx, News::Delta("old".into(), long.clone()));
    news(cx, News::Item("old".into(), Item::Note { text: "a guard says no".into(), error: true }));
    news(cx, News::Item("old".into(), Item::Text { text: long.clone() }));
    news(cx, News::Asks("old".into(), vec![]));
    let texts = d.shell.read_with(cx, |s, cx| s.conversation.read(cx).texts());
    assert_eq!(texts[1..].concat(), long);
    news(cx, done);
    assert!(live(cx), "how long it took stays, so nothing jumps");
}

#[gpui::test]
fn the_list_is_searched_by_title_and_folder(cx: &mut TestAppContext) {
    let (d, cx) = open("search", cx);
    let found = |cx: &mut VisualTestContext, text: &'static str| {
        cx.update(|window, cx| {
            d.shell.update(cx, |s, cx| {
                s.chats[0].title = "Fix the Build".into();
                s.chats[0].cwd = PathBuf::from("C:\\Games");
                s.find.update(cx, |f, cx| f.set_value(text, window, cx));
                s.lines(cx).iter().filter(|l| matches!(l, side::Line::Chat(_))).count()
            })
        })
    };
    // Without words the old one is folded away; whoever looks for it finds it.
    assert_eq!(["", "build games", "BUILD", "other"].map(|t| found(cx, t)), [0, 1, 1, 0]);
}

#[test]
fn an_age_is_short() {
    let minute = 60_000;
    let shown = [0, 5, 60, 1439, 1440, 50_000].map(|m| parts::age(7, 7 + m * minute));
    assert_eq!(shown, ["now", "5m", "1h", "23h", "1d", "34d"]);
}

#[gpui::test]
fn no_folder_stays_no_folder(cx: &mut TestAppContext) {
    let (d, cx) = open("bare", cx);
    let folder = |cx: &mut VisualTestContext| d.shell.read_with(cx, |s, cx| s.composer.read(cx).folder().cloned());
    assert_eq!(folder(cx), Some(PathBuf::from("C:\\")));
    d.shell.update(cx, |s, cx| s.composer.update(cx, |c, cx| c.no_folder(cx)));
    cx.update(|window, cx| {
        d.shell.update(cx, |s, cx| {
            s.visit(Page::Plugins, window, cx);
            s.step(true, window, cx);
        })
    });
    assert_eq!(folder(cx), None);
    // Only for that one: the next chat begins where the last one was.
    cx.simulate_input("go");
    cx.simulate_keystrokes("enter");
    wait(&d, cx, "the chat", |s, _| matches!(s.page, Page::Chat(Some(_))));
}

#[gpui::test]
fn a_long_text_fits_the_smallest_window(cx: &mut TestAppContext) {
    let (d, cx) = open("small", cx);
    cx.simulate_resize(size(px(720.), px(420.)));
    let files: Vec<_> = (0..10).map(|i| d.home.join(format!("notes{i}.txt"))).collect();
    files.iter().for_each(|f| fs::write(f, "x").unwrap());
    d.shell.update(cx, |s, cx| s.composer.update(cx, |c, cx| c.attach(files, cx)));
    for _ in 0..13 {
        cx.simulate_input("line");
        cx.simulate_keystrokes("shift-enter");
    }
    for chat in [None, Some("old")] {
        way(cx);
        let bottom = cx.debug_bounds("composer").unwrap().bottom();
        assert!(bottom <= px(420.), "{chat:?} {bottom:?}");
        let text = d.shell.read_with(cx, |s, cx| s.composer.read(cx).typed(cx));
        let Some(id) = chat else {
            assert!(text.lines().count() > 12);
            cx.update(|window, cx| d.shell.update(cx, |s, cx| s.go(Some("old".into()), window, cx)));
            for _ in 0..13 {
                cx.simulate_input("line");
                cx.simulate_keystrokes("shift-enter");
            }
            continue;
        };
        assert!(d.shell.read_with(cx, |s, _| s.page == Page::Chat(Some(id.into()))));
    }
}

#[test]
fn a_card_can_be_seen() {
    for [bg, side, card, ..] in look::SHADES {
        assert!(card != bg && card != side);
    }
}

fn over(cx: &mut VisualTestContext, what: &str) -> Point<Pixels> {
    let what: &'static str = Box::leak(what.to_string().into_boxed_str());
    let at = cx.debug_bounds(what).unwrap_or_else(|| panic!("{what} isn't there")).center();
    cx.simulate_mouse_move(at, None, Modifiers::default());
    cx.update(|window, _| window.refresh());
    cx.run_until_parked();
    at
}
/// A chat's buttons are there only while the mouse is on it.
fn click(cx: &mut VisualTestContext, chat: &str, what: &str) {
    if !chat.is_empty() {
        over(cx, &format!("chat-{chat}"));
    }
    let at = over(cx, what);
    cx.simulate_click(at, Modifiers::default());
}

#[gpui::test]
fn the_list_is_an_inbox(cx: &mut TestAppContext) {
    let (d, cx) = open("inbox", cx);
    let lines = |cx: &mut VisualTestContext| {
        d.shell.read_with(cx, |s, cx| {
            let line = |l| match l {
                side::Line::Head(shelf, n) => format!("{shelf:?} {n}"),
                side::Line::Chat(i) => s.chats[i].title.clone(),
                side::Line::Empty => "empty".into(),
            };
            s.lines(cx).into_iter().map(line).collect::<Vec<_>>()
        })
    };
    assert_eq!(lines(cx), ["Inbox 0", "empty", "Settled 1"]);
    click(cx, "", "shelf-Settled");
    assert_eq!(lines(cx), ["Inbox 0", "empty", "Settled 1", "Old"]);
    // Back into the inbox with its button, which must not open the chat as well.
    click(cx, "old", "back-old");
    wait(&d, cx, "the old one", |s, _| s.chats[0].shelf(harness::base::store::now()) == Shelf::Inbox);
    assert_eq!(lines(cx), ["Inbox 1", "Old"]);
    assert!(d.shell.read_with(cx, |s, _| s.page == Page::Chat(None)));

    // A second one is written to, works, and is put away while it is open: the next one opens.
    cx.simulate_input("second");
    cx.simulate_keystrokes("enter");
    wait(&d, cx, "the answer", |s, _| s.chats.len() == 2 && s.chats.iter().all(|c| !c.working));
    wait(&d, cx, "the chat", |s, _| matches!(s.page, Page::Chat(Some(_))));
    assert_eq!(lines(cx), ["Inbox 2", "second", "Old"]);
    let id = d.shell.read_with(cx, |s, _| s.chats[0].id.clone());
    click(cx, &id, &format!("done-{id}"));
    wait(&d, cx, "the next chat", |s, _| s.page == Page::Chat(Some("old".into())));
    wait(&d, cx, "its place", |s, _| s.chats.iter().any(|c| c.inbox.settled));
    assert_eq!(lines(cx), ["Inbox 1", "Old", "Settled 1", "second"]);
    // Old came back last, but a new chat goes on from the one used last.
    let last = d.shell.update(cx, |s, _| {
        s.chats.sort_by_key(|c| c.id != "old");
        s.last().unwrap().id.clone()
    });
    assert_eq!(last, id);
    // The last one: then there is a new chat to begin with.
    click(cx, "old", "done-old");
    wait(&d, cx, "an empty inbox", |s, _| s.page == Page::Chat(None) && s.chats.iter().all(|c| c.inbox.settled));
    assert_eq!(lines(cx)[..2], ["Inbox 0", "empty"]);
}
