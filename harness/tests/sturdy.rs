//! Nothing gets lost, doubled or stuck, whatever happens at the same time; and what breaks takes nothing else with it.
mod pretend;
mod rig;

use harness::{engines::Engine, schema::*};
use pretend::{Pretend, choice};
use rig::{Seen, clean, until};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};

struct Bench {
    seen: Seen,
    home: PathBuf,
}
impl Drop for Bench {
    fn drop(&mut self) {
        self.seen.core.close();
        clean(&self.home);
    }
}
fn bench_in(home: PathBuf, idle: Duration) -> Bench {
    let engines: Vec<Arc<dyn Engine>> = vec![Arc::new(Pretend)];
    Bench { seen: Seen::open(&home, Some(engines), Some(idle)), home }
}
fn bench() -> Bench {
    bench_in(rig::folder(), Duration::from_secs(60))
}
impl Bench {
    fn chat(&self, first: &str) -> String {
        let id = self.seen.create(None, choice(), first.into());
        self.seen.items(&id);
        id
    }
    fn texts(&self, id: &str) -> Vec<String> {
        let text = |i| if let Item::Text { text } | Item::Note { text, .. } = i { Some(text) } else { None };
        self.seen.items(id).into_iter().filter_map(text).collect()
    }
}

/// Repeatable chance.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: u64) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) % sides
    }
}

#[test]
fn everything_at_once() {
    // The engine closes all the time, too.
    let b = bench_in(rig::folder(), Duration::from_millis(3));
    let ids: Vec<String> = (0..6).map(|n| b.chat(&format!("start {n}"))).collect();
    thread::scope(|s| {
        for t in 0..8u64 {
            let (b, ids) = (&b, &ids);
            s.spawn(move || {
                let mut d = Dice(t + 1);
                for n in 0..250 {
                    let id = ids[d.roll(6) as usize].clone();
                    match d.roll(20) {
                        0..=8 => b.seen.send(
                            &id,
                            &format!(
                                "m{t}-{n} {}",
                                ["", "ask", "crash", "long"]
                                    [d.roll(8).min(3) as usize % 4 * usize::from(d.roll(4) == 0)]
                            ),
                        ),
                        9..=11 => b.seen.core.tell(Command::Stop(id)),
                        12 => b.seen.core.tell(Command::Change(id, Choice { effort: Effort::High, ..choice() })),
                        13..=16 => {
                            let ask = b.seen.news.lock().asks.get(&id).and_then(|a| a.first().cloned());
                            if let Some(a) = ask {
                                b.seen.core.tell(Command::Answer { chat: id, ask: a.id, yes: d.roll(2) == 0 });
                            }
                        }
                        17 => b.seen.core.tell(Command::Open(id)),
                        18 => b.seen.core.tell(Command::Look),
                        _ => thread::sleep(Duration::from_millis(d.roll(6))),
                    }
                }
            });
        }
    });
    // Whatever is still asked is answered, until all is quiet.
    let end = Instant::now() + Duration::from_secs(60);
    while ids.iter().any(|id| b.seen.working(id)) {
        assert!(Instant::now() < end, "a chat is stuck");
        let asks = b.seen.news.lock().asks.clone();
        for (chat, a) in asks.into_iter().filter_map(|(c, a)| Some((c, a.first()?.id.clone()))) {
            b.seen.core.tell(Command::Answer { chat, ask: a, yes: true });
        }
        thread::sleep(Duration::from_millis(5));
    }
    // What was shown bit by bit is what is saved, and no message is lost or doubled.
    let shown = b.seen.news.lock().items.clone();
    let mut times: HashMap<String, usize> = HashMap::new();
    for id in &ids {
        let saved = b.seen.items(id);
        assert!(shown[id] == saved, "shown and saved differ");
        let late = |i: &Item| matches!(i, Item::Note { text, .. } if text == "closed");
        assert!(!saved.iter().any(late), "an engine that was closed was still listened to");
        for i in saved {
            if let Item::User { text, .. } = i {
                *times.entry(text).or_default() += 1;
            }
        }
    }
    let known = b.seen.news.lock();
    for m in &known.returned {
        *times.entry(m.text.clone()).or_default() += 1;
    }
    let sent = times.keys().filter(|t| t.starts_with('m')).count();
    assert!(sent > 700, "{sent}");
    let wrong: Vec<_> = times.iter().filter(|(_, n)| **n != 1).collect();
    assert!(wrong.is_empty(), "{wrong:?}");
    // Every message that went out is there: each thread's dice say how many.
    let expected: usize = (0..8u64).map(|t| sends(t + 1)).sum();
    assert_eq!(sent, expected);
    let odd: Vec<_> = known.toasts.iter().filter(|t| !t.contains("wait until it is done")).collect();
    assert!(odd.is_empty(), "{odd:?}");
}
/// How often the loop above sends with these dice.
fn sends(seed: u64) -> usize {
    let (mut d, mut n) = (Dice(seed), 0);
    for _ in 0..250 {
        d.roll(6);
        match d.roll(20) {
            0..=8 => {
                d.roll(8);
                d.roll(4);
                n += 1;
            }
            19 => drop(d.roll(6)),
            _ => {}
        }
    }
    n
}

#[test]
fn a_broken_engine_takes_nothing_with_it() {
    let b = bench();
    let (bad, good) = (b.chat("crash now"), b.chat("long one"));
    b.seen.quiet(&bad);
    assert_eq!(b.texts(&bad), ["w0 w1 w2 ", "it crashed"]);
    b.seen.send(&bad, "and now?");
    b.seen.quiet(&bad);
    assert_eq!(b.texts(&bad).last().unwrap(), "answer to and now?");
    // A mistake inside the harness itself.
    b.seen.send(&bad, "break Venclave");
    until("the note", || b.texts(&bad).last().filter(|t| t.contains("went wrong inside Venclave")).cloned());
    b.seen.send(&bad, "and now?");
    b.seen.quiet(&bad);
    assert_eq!(b.texts(&bad).last().unwrap(), "answer to and now?");
    b.seen.quiet(&good);
    assert_eq!(b.texts(&good), ["answer to long one"]);
}

#[test]
fn a_hung_engine_can_be_stopped() {
    let b = bench();
    let id = b.chat("hang");
    b.seen.core.tell(Command::Stop(id.clone()));
    let since = Instant::now();
    b.seen.quiet(&id);
    assert!(since.elapsed() < Duration::from_secs(8));
    b.seen.send(&id, "still there?");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id), ["answer to still there?"]);
}

#[test]
fn a_crashed_plugin_comes_back() {
    let home = rig::folder();
    // It dies whenever it hears "die", and each start counts.
    let py = r#"import venclave, os
venclave.set("starts", (venclave.get("starts") or 0) + 1)
@venclave.on("message")
def message(m):
    if "die" in m["text"]: os._exit(3)
    return m["text"] + " seen"
"#;
    rig::plugin(&home, "Weak", "index.py", py, r#"{"defaultEnabled":true}"#);
    let b = bench_in(home, Duration::from_secs(60));
    let id = b.chat("die");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id), ["answer to die"], "the message goes out without it");
    b.seen.send(&id, "back?");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id).last().unwrap(), "answer to back? seen");
    // Over and over: it is left alone, and says so.
    for _ in 0..4 {
        b.seen.send(&id, "die");
        b.seen.quiet(&id);
    }
    b.seen.toast("Weak keeps breaking");
    assert!(b.seen.error("Weak").contains("code 3"));
    let starts = fs::read_to_string(b.home.join("data").join("Weak.json")).unwrap();
    assert!(starts.contains('4'), "{starts}");
    // Turning it on again gives it a new chance.
    b.seen.core.tell(Command::Turn { plugin: "Weak".into(), on: true });
    b.seen.ready("Weak");
}

#[test]
fn a_cut_off_turn_is_said() {
    let home = rig::folder();
    let chat = r#"[{"id":"cut","title":"x","cwd":"C:\\","engine":"pretend","model":"one","session":null,"updated":1,"working":true}]"#;
    fs::write(home.join("threads.json"), chat).unwrap();
    let b = bench_in(home, Duration::from_secs(60));
    assert!(b.texts("cut")[0].contains("ended while this was running"));
    assert!(!b.seen.working("cut"));
}

/// A message plugin that takes a while.
const SLOW: &str = r#"
import time, venclave
@venclave.on("message")
def message(m):
    if "slow" in m["text"]: time.sleep(1.5)
"#;
const ON: &str = r#"{"defaultEnabled":true}"#;

fn users(b: &Bench, id: &str) -> Vec<String> {
    let text = |i| if let Item::User { text, .. } = i { Some(text) } else { None };
    b.seen.items(id).into_iter().filter_map(text).collect()
}

#[test]
fn an_engine_that_ends_does_not_end_the_next_turn() {
    let home = rig::folder();
    rig::plugin(&home, "Slow", "index.py", SLOW, ON);
    let b = bench_in(home, Duration::from_secs(60));
    b.seen.ready("Slow");
    let id = b.chat("one and ends");
    b.seen.send(&id, "slow two");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id), ["answer to one and ends", "an error", "answer to slow two"]);
    // One that ends before it began: the message goes to a new one, once.
    b.seen.send(&id, "stillborn");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id).last().unwrap(), "answer to stillborn");
    b.seen.send(&id, "never lives");
    b.seen.quiet(&id);
    assert_eq!(b.texts(&id).last().unwrap(), "stillborn");
}

#[test]
fn a_message_that_was_not_sent_is_not_lost() {
    let home = rig::folder();
    rig::plugin(&home, "Slow", "index.py", SLOW, ON);
    let b = bench_in(home.clone(), Duration::from_secs(60));
    b.seen.ready("Slow");
    let id = b.chat("hello");
    b.seen.quiet(&id);
    // Stopped while a plugin still looks at it: it comes back, and is not in the chat.
    b.seen.send(&id, "slow one");
    b.seen.core.tell(Command::Stop(id.clone()));
    b.seen.quiet(&id);
    thread::sleep(Duration::from_millis(1800));
    assert_eq!(users(&b, &id), ["hello"]);
    assert_eq!(b.seen.news.lock().returned, ["slow one".into()]);
    // Closed meanwhile: it is there after the next start, and so is the one that waited.
    b.seen.send(&id, "slow two");
    b.seen.send(&id, "three");
    b.seen.items(&id);
    b.seen.core.close();
    let b = bench_in(home, Duration::from_secs(60));
    assert_eq!(users(&b, &id), ["hello", "slow two", "three"]);
    assert_eq!(b.texts(&id).iter().filter(|t| t.contains("before this was sent")).count(), 2);
    assert!(!b.seen.working(&id));
}

fn stops(p: &harness::plugins::Plugins) -> Result<(), String> {
    let step = harness::plugins::Step { name: "Bash".into(), input: serde_json::json!({}), cwd: String::new() };
    p.before(step).map(|_| ())
}
fn plugins(home: &std::path::Path) -> Arc<harness::plugins::Plugins> {
    harness::plugins::Plugins::open(home, home.join("none"), Arc::new(|_| {}), || {}).unwrap()
}

#[test]
fn a_guard_can_not_hang_or_slip_away() {
    // In a coroutine, where a limit on the main part does not reach; and in one endless library call.
    for body in [
        "coroutine.wrap(function() while true do end end)()",
        "string.find(string.rep('a', 60000), string.rep('a-', 30) .. 'b')",
    ] {
        let home = rig::folder();
        rig::plugin(
            &home,
            "Guard",
            "index.lua",
            &format!("venclave.tool('ready', '', {{}}, function() end) venclave.on('before', function() {body} end)"),
            ON,
        );
        let p = plugins(&home);
        until("the guard", || p.tools().iter().any(|t| t.name == "ready").then_some(()));
        let since = Instant::now();
        assert!(stops(&p).unwrap_err().contains("took too long"), "{body}");
        assert!(since.elapsed() < Duration::from_secs(12), "{body}: {:?}", since.elapsed());
        clean(&home);
    }
    // One whose plugin.json can't be read may be a guard.
    let home = rig::folder();
    rig::plugin(
        &home,
        "Guard",
        "index.lua",
        "venclave.on('before', function() return 'no' end)",
        r#"{"defaultEnabled":true,}"#,
    );
    let p = plugins(&home);
    assert!(stops(&p).unwrap_err().contains("plugin.json"));
    clean(&home);
}

#[test]
fn a_plugin_can_save_when_it_ends() {
    let home = rig::folder();
    let lua = "venclave.set('starts', (venclave.get('starts') or 0) + 1)
        venclave.on('stop', function() venclave.set('stops', (venclave.get('stops') or 0) + 1) end)";
    rig::plugin(&home, "Keeps", "index.lua", lua, ON);
    let b = bench_in(home, Duration::from_secs(60));
    b.seen.ready("Keeps");
    for _ in 0..5 {
        b.seen.core.tell(Command::Turn { plugin: "Keeps".into(), on: true });
        thread::sleep(Duration::from_millis(100));
    }
    b.seen.ready("Keeps");
    let kept = until("all saved", || {
        let text = fs::read_to_string(b.home.join("data").join("Keeps.json")).ok()?;
        let v: serde_json::Value = serde_json::from_str(&text).ok()?;
        (v["starts"].as_i64()? == v["stops"].as_i64()? + 1).then_some(v)
    });
    assert!(kept["stops"].as_i64() >= Some(1), "{kept}");
}

#[test]
fn a_plugin_json_in_another_encoding_is_not_ignored() {
    let home = rig::folder();
    rig::plugin(&home, "Guard", "index.lua", "venclave.on('before', function() return 'no' end)", ON);
    let file = home.join("plugins").join("Guard").join("plugin.json");
    fs::write(&file, ON.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()).unwrap();
    let p = plugins(&home);
    assert!(stops(&p).unwrap_err().contains("plugin.json"));
    clean(&home);
}

/// Off and on again: the new one starts only when the old one has said goodbye.
#[test]
fn never_two_of_one_plugin() {
    let home = rig::folder();
    let lua = "venclave.set('seen', venclave.get('left') or 0)
        venclave.on('stop', function() local e = os.clock() + 0.8 while os.clock() < e do end venclave.set('left', (venclave.get('left') or 0) + 1) end)";
    rig::plugin(&home, "Slow", "index.lua", lua, ON);
    let b = bench_in(home, Duration::from_secs(60));
    b.seen.ready("Slow");
    for on in [false, true] {
        b.seen.core.tell(Command::Turn { plugin: "Slow".into(), on });
    }
    let seen = until("the second one", || {
        let v: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(b.home.join("data").join("Slow.json")).ok()?).ok()?;
        v["left"].is_number().then_some(())?;
        (v["seen"] == 1).then_some(v)
    });
    assert_eq!(seen["left"], 1);
}

#[test]
fn a_cut_off_turn_is_said_with_others_waiting() {
    let b = bench();
    let id = b.chat("long one");
    until("work", || b.seen.items(&id).len().ge(&1).then_some(()));
    b.seen.send(&id, "two");
    b.seen.items(&id);
    b.seen.core.close();
    let b = bench_in(b.home.clone(), Duration::from_secs(60));
    let said = b.texts(&id).join(" / ");
    assert!(said.contains("while this was running") && said.contains("before this was sent"), "{said}");
}
