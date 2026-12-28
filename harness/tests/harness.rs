//! The harness without its window, with the real Claude Code, against a stand-in model server on this PC. Nothing goes
//! to Anthropic. Each test has a folder and a server of its own, so they run side by side.
//! `cargo test -- --include-ignored` also compiles a Blood plugin. See `sturdy.rs` for crashes, hangs and races.
mod rig;

use harness::schema::*;
use rig::{Seen, clean, until};
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

/// What the stand-in model says next: a text, or a step it wants to take.
#[derive(Clone)]
enum Say {
    Text(&'static str),
    Use(&'static str, Value),
}
use Say::*;

struct Rig {
    seen: Seen,
    home: PathBuf,
    work: PathBuf,
    script: Arc<Mutex<Vec<Say>>>,
    asked: Arc<Mutex<Vec<String>>>,
    auth: Arc<Mutex<Vec<String>>>,
}

const ON: &str = r#"{"defaultEnabled":true}"#;

fn rig(plugins: &[(&str, &str, &str, &str)]) -> Rig {
    rig_with(plugins, |_| {}, None)
}
fn rig_with(plugins: &[(&str, &str, &str, &str)], prepare: impl FnOnce(&Path), idle: Option<Duration>) -> Rig {
    let home = rig::folder();
    let work = home.join("work dir é");
    fs::create_dir_all(&work).unwrap();
    for (n, f, b, a) in plugins {
        rig::plugin(&home, n, f, b, a);
    }
    let (script, seen, auth) = <(Arc<Mutex<Vec<Say>>>, Arc<Mutex<Vec<String>>>, Arc<Mutex<Vec<String>>>)>::default();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = server.local_addr().unwrap().port();
    let (s, e, a) = (script.clone(), seen.clone(), auth.clone());
    thread::spawn(move || {
        for c in server.incoming().flatten() {
            let (s, e, a) = (s.clone(), e.clone(), a.clone());
            thread::spawn(move || model(c, &s, &e, &a));
        }
    });
    fs::write(
        home.join("config.json"),
        json!({"local": [{"id": "fake", "name": "Fake", "url": format!("http://127.0.0.1:{port}")}]}).to_string(),
    )
    .unwrap();
    prepare(&home);
    Rig { seen: Seen::open(&home, None, idle), home, work, script, asked: seen, auth }
}
impl Drop for Rig {
    fn drop(&mut self) {
        self.seen.core.close();
        clean(&self.home);
    }
}

fn model(
    c: std::net::TcpStream,
    script: &Mutex<Vec<Say>>,
    seen: &Mutex<Vec<String>>,
    auth: &Mutex<Vec<String>>,
) -> Option<()> {
    let mut r = BufReader::new(c.try_clone().ok()?);
    let mut c = c;
    loop {
        let (mut first, mut len) = (String::new(), 0);
        if r.read_line(&mut first).ok()? == 0 {
            return None;
        }
        loop {
            let mut h = String::new();
            r.read_line(&mut h).ok()?;
            if h.trim().is_empty() {
                break;
            }
            let l = h.to_lowercase();
            if let Some(v) = l.strip_prefix("content-length:") {
                len = v.trim().parse().ok()?;
            }
            if l.starts_with("authorization:") || l.starts_with("x-api-key:") {
                auth.lock().unwrap().push(h.trim().to_string());
            }
        }
        let mut body = vec![0; len];
        r.read_exact(&mut body).ok()?;
        let q: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        let mut reply = |kind: &str, b: String| {
            write!(c, "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n{b}", b.len()).ok()
        };
        if first.contains("/v1/models") {
            reply("application/json", json!({"data": [{"id": "stand-in"}]}).to_string())?;
            continue;
        }
        if !first.contains("/v1/messages") || first.contains("count_tokens") {
            reply("application/json", json!({"input_tokens": 1}).to_string())?;
            continue;
        }
        let main = q["tools"].as_array().is_some_and(|t| !t.is_empty());
        let say = if main {
            seen.lock().unwrap().push(q["messages"].to_string());
            let mut s = script.lock().unwrap();
            if s.is_empty() { Text("nothing left") } else { s.remove(0) }
        } else {
            Text("ok")
        };
        let (block, delta, stop) = match &say {
            Text(t) => (json!({"type": "text", "text": ""}), json!({"type": "text_delta", "text": t}), "end_turn"),
            Use(n, i) => (
                json!({"type": "tool_use", "id": format!("tu_{}", seen.lock().unwrap().len()), "name": n, "input": {}}),
                json!({"type": "input_json_delta", "partial_json": i.to_string()}),
                "tool_use",
            ),
        };
        let start = json!({"id": "m", "type": "message", "role": "assistant", "model": q["model"], "content": [], "stop_reason": null, "usage": {"input_tokens": 1, "output_tokens": 1}});
        if q["stream"] == true {
            let all = [
                json!({"type": "message_start", "message": start}),
                json!({"type": "content_block_start", "index": 0, "content_block": block}),
                json!({"type": "content_block_delta", "index": 0, "delta": delta}),
                json!({"type": "content_block_stop", "index": 0}),
                json!({"type": "message_delta", "delta": {"stop_reason": stop}, "usage": {"output_tokens": 1}}),
                json!({"type": "message_stop"}),
            ];
            reply(
                "text/event-stream",
                all.iter().map(|e| format!("event: {}\ndata: {e}\n\n", e["type"].as_str().unwrap())).collect(),
            )?;
        } else {
            let mut m = start;
            m["content"] = json!([{"type": "text", "text": "ok"}]);
            m["stop_reason"] = json!("end_turn");
            reply("application/json", m.to_string())?;
        }
    }
}

fn on(mode: Mode) -> Choice {
    Choice { engine: "fake".into(), model: "stand-in".into(), mode, ..Default::default() }
}

impl Rig {
    fn chat(&self, mode: Mode) -> String {
        self.say(&[Text("hi")]);
        let id = self.seen.create(Some(self.work.clone()), on(mode), "hello".into());
        self.seen.quiet(&id);
        id
    }
    fn say(&self, s: &[Say]) {
        *self.script.lock().unwrap() = s.to_vec();
        self.asked.lock().unwrap().clear();
    }
    fn requests(&self) -> Vec<String> {
        self.asked.lock().unwrap().clone()
    }
    fn turn(&self, id: &str, text: &str, s: &[Say], yes: Option<bool>) -> Vec<Item> {
        self.say(s);
        let from = self.seen.items(id).len();
        self.seen.send(id, text);
        if let Some(yes) = yes {
            let ask = self.seen.asked(id).id;
            self.seen.core.tell(Command::Answer { chat: id.into(), ask, yes });
        }
        self.seen.quiet(id);
        self.seen.items(id).split_off(from)
    }
    fn write(&self, name: &str, content: &str) -> Say {
        Use("Write", json!({"file_path": self.work.join(name), "content": content}))
    }
    fn exists(&self, name: &str) -> bool {
        self.work.join(name).exists()
    }
}

fn result(items: &[Item]) -> (String, bool) {
    items
        .iter()
        .find_map(|i| if let Item::Result { text, error, .. } = i { Some((text.clone(), *error)) } else { None })
        .unwrap_or_else(|| panic!("no result in {items:?}"))
}
fn bash(c: &str) -> Say {
    Use("Bash", json!({"command": c, "description": "x"}))
}

#[test]
fn answers_and_remembers() {
    let r = rig_with(&[], |_| {}, Some(Duration::from_millis(300)));
    let bad = |cwd: Option<&str>, engine: &str, model: &str, why: &str| {
        let on = Choice { engine: engine.into(), model: model.into(), ..Default::default() };
        r.seen.core.tell(Command::Send { chat: None, cwd: cwd.map(PathBuf::from), on, message: "x".into() });
        r.seen.toast(why);
        until("the message back", || r.seen.news.lock().returned.pop().filter(|m| m.text == "x"));
    };
    bad(Some("C:\\no\\such"), "fake", "stand-in", "does not exist");
    bad(None, "nobody", "x", "no engine");
    bad(None, "fake", "--x", "choose a model");
    let id = r.chat(Mode::Ask);
    assert_eq!(
        r.seen.items(&id),
        [Item::User { text: "hello".into(), sent: None, files: vec![] }, Item::Text { text: "hi".into() }]
    );
    assert!(r.seen.news.lock().deltas > 0);
    let auth = r.auth.lock().unwrap().clone();
    assert!(!auth.is_empty() && auth.iter().all(|a| a.to_lowercase() == "authorization: bearer local"), "{auth:?}");
    until("the models", || {
        r.seen.news.lock().engines.iter().any(|e| e.id == "fake" && e.models.len() == 1).then_some(())
    });
    thread::sleep(Duration::from_millis(1200)); // its engine was closed meanwhile
    r.turn(&id, "again", &[Text("ok")], None);
    assert!(r.requests()[0].contains("hello"));
    r.say(&[Text("one"), Text("two")]);
    r.seen.send(&id, "first");
    r.seen.send(&id, "second");
    until("both answers", || (r.seen.items(&id).last() == Some(&Item::Text { text: "two".into() })).then_some(()));
    let said: Vec<_> = r
        .seen
        .items(&id)
        .into_iter()
        .rev()
        .take(4)
        .map(|i| match i {
            Item::User { text, .. } | Item::Text { text } => text,
            i => panic!("{i:?}"),
        })
        .collect();
    assert_eq!(said, ["two", "second", "one", "first"]);
    r.seen.quiet(&id);
    r.seen.core.tell(Command::Remove(id.clone()));
    assert!(r.seen.items(&id).is_empty() && r.seen.news.lock().chats.is_empty());
}

#[test]
fn approvals_and_guards() {
    let py = r#"
import venclave
@venclave.on("before")
def one(step):
    if step["name"] == "Write" and step["input"]["content"] == "bad": return "no bad files"
    if step["name"] == "Write": return {"input": {**step["input"], "content": step["input"]["content"] + " from python"}}
@venclave.on("before")
def two(step): return False
@venclave.on("after")
def after(step):
    if step["name"] == "Write": return "remember the file"
"#;
    let r = rig(&[
        ("PyOne", "index.py", py, ON),
        (
            "LuaOne",
            "index.lua",
            r#"venclave.on("message", function(m) if m.text:find("shout") then return m.text:upper() end end)"#,
            ON,
        ),
    ]);
    let id = r.chat(Mode::Ask);
    assert!(
        matches!(&r.turn(&id, "shout this", &[Text("ok")], None)[0], Item::User { sent: Some(s), .. } if s == "SHOUT THIS")
    );
    r.turn(&id, "write", &[r.write("a.txt", "made"), Text("done")], Some(true));
    assert_eq!(fs::read_to_string(r.work.join("a.txt")).unwrap(), "made from python");
    assert!(r.requests()[1].contains("remember the file"));
    assert!(
        result(&r.turn(&id, "write", &[r.write("b.txt", "made"), Text("fine")], Some(false))).1 && !r.exists("b.txt")
    );
    assert!(
        result(&r.turn(&id, "write", &[r.write("c.txt", "bad"), Text("fine")], None)).0.contains("PyOne: no bad files")
            && !r.exists("c.txt")
    );
    assert!(
        result(&r.turn(&id, "push", &[bash("git push --force origin main"), Text("fine")], None))
            .0
            .contains("SafeSteps")
    );
    assert!(result(&r.turn(&id, "say", &[bash("echo one-two"), Text("fine")], None)).0.contains("one-two"));
}

#[test]
fn files_and_no_folder() {
    let r = rig(&[]);
    let (picture, text) = (r.work.join("a.PNG"), r.work.join("notes ü.txt"));
    fs::write(&picture, include_bytes!("../../assets/venclave.png")).unwrap();
    fs::write(&text, "x").unwrap();
    // Without any compression, as Windows gives a copied screenshot: 2 x 1, two colours.
    let mut bmp = b"BM\x3e\0\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0\x02\0\0\0\x01\0\0\0\x01\0\x18\0".to_vec();
    bmp.extend([0; 24]);
    bmp.extend([255, 0, 0, 0, 0, 255, 0, 0]);
    let (kept, pasted) = (r.seen.core.keep(&bmp).unwrap(), r.work.join("old.bmp"));
    let packed = || fs::read(&kept).is_ok_and(|f| f.starts_with(b"\x89PNG"));
    let soon = |_| {
        packed() || {
            std::thread::sleep(std::time::Duration::from_millis(50));
            false
        }
    };
    assert!(kept.extension().unwrap() == "png" && (0..100).any(soon));
    let broken = r.work.join("broken.png");
    fs::write(&broken, "version https://git-lfs").unwrap();
    fs::write(&pasted, &bmp).unwrap();
    r.say(&[r.write("free.txt", "x"), Text("seen")]);
    let on = Choice { effort: Effort::High, ..on(Mode::Bypass) };
    let id = r.seen.create(
        None,
        on,
        Message { text: String::new(), files: vec![picture.clone(), text.clone(), pasted, broken] },
    );
    r.seen.quiet(&id);
    let cwd = r.seen.news.lock().chats[0].cwd.clone();
    assert!(cwd.is_dir() && r.seen.core.is_scratch(&cwd));
    let sent = r.requests()[0].clone();
    assert!(
        sent.matches("image/png").count() == 2
            && sent.contains("notes ü.txt")
            && !sent.contains("old.bmp")
            && sent.contains("broken.png")
    );
    assert!(r.exists("free.txt"), "bypass asks nothing: {:?}", r.seen.items(&id));
    assert!(matches!(&r.seen.items(&id)[0], Item::User { files, .. } if files.len() == 4));
    assert!(r.seen.news.lock().chats[0].context > 0., "how full the memory is");
    // Bypassing asks the user nothing, but the plugins still watch.
    assert!(result(&r.turn(&id, "push", &[bash("git push --force"), Text("fine")], None)).0.contains("SafeSteps"));
    fs::remove_file(&picture).unwrap();
    let message = Message { text: "again".into(), files: vec![picture] };
    r.seen.core.tell(Command::Send { chat: Some(id.clone()), cwd: None, on: Choice::default(), message });
    r.seen.quiet(&id);
    assert!(matches!(r.seen.items(&id).last(), Some(Item::Note { error: true, .. })));
    r.turn(&id, "and on", &[Text("fine")], None);
}

#[test]
fn stop_means_stop() {
    let slow = r#"venclave.on("message", function(m) if m.text == "slow" then local t = os.clock() while os.clock() - t < 1.5 do end end end)"#;
    let r = rig(&[("Slow", "index.lua", slow, r#"{"defaultEnabled":true,"uses":["message"]}"#)]);
    let id = r.chat(Mode::Edit);
    r.turn(&id, "hello", &[Text("hi")], None);
    // While a plugin still looks at the message.
    r.say(&[r.write("late.txt", "x"), Text("done")]);
    r.seen.send(&id, "slow");
    thread::sleep(Duration::from_millis(300));
    r.seen.core.tell(Command::Stop(id.clone()));
    r.seen.items(&id);
    assert!(!r.seen.working(&id));
    thread::sleep(Duration::from_millis(2500));
    assert!(!r.exists("late.txt") && r.requests().is_empty());
    // While it waits for an answer; and the clock of that stop leaves the next turn alone.
    r.seen.core.tell(Command::Change(id.clone(), on(Mode::Ask)));
    r.say(&[r.write("d.txt", "x"), Text("late")]);
    r.seen.send(&id, "write");
    r.seen.asked(&id);
    r.seen.core.tell(Command::Stop(id.clone()));
    r.seen.quiet(&id);
    assert!(!r.exists("d.txt") && r.seen.asks(&id).is_empty());
    assert!(!r.seen.items(&id).iter().any(|i| matches!(i, Item::Note { .. })), "{:?}", r.seen.items(&id));
    r.say(&[r.write("e.txt", "x"), Text("made it")]);
    r.seen.send(&id, "write");
    let a = r.seen.asked(&id);
    thread::sleep(Duration::from_secs(6));
    r.seen.core.tell(Command::Answer { chat: id.clone(), ask: a.id.clone(), yes: true });
    r.seen.quiet(&id);
    assert!(r.exists("e.txt") && r.seen.items(&id).last() == Some(&Item::Text { text: "made it".into() }));
    // Deleting ends it at once.
    r.say(&[r.write("f.txt", "x"), Text("no"), Text("no")]);
    r.seen.send(&id, "write");
    r.seen.asked(&id);
    let asked = r.requests().len();
    r.seen.core.tell(Command::Remove(id.clone()));
    thread::sleep(Duration::from_millis(1500));
    assert!(!r.exists("f.txt") && r.requests().len() == asked);
}

#[test]
fn a_broken_guard_stops_steps() {
    let hang = r#"venclave.on("before", function(s) if s.input.content == "hang" then while true do end end if s.input.content == "bad" then return "never" end end)"#;
    let r = rig(&[
        ("Guard", "index.lua", hang, ON),
        ("Extra", "index.lua", "error('no')", r#"{"defaultEnabled":true,"uses":["notify"]}"#),
    ]);
    let id = r.chat(Mode::Edit);
    assert!(r.seen.error("Extra").contains("no"));
    r.turn(&id, "write", &[r.write("ok.txt", "x"), Text("ok")], None);
    assert!(r.exists("ok.txt"), "a broken plugin that watches nothing is in nobody's way");
    assert!(result(&r.turn(&id, "write", &[r.write("a.txt", "hang"), Text("ok")], None)).0.contains("Guard"));
    // It hung, so it was ended and started again: it still watches.
    assert!(result(&r.turn(&id, "write", &[r.write("b.txt", "bad"), Text("ok")], None)).0.contains("Guard: never"));
    assert!(!r.exists("a.txt") && !r.exists("b.txt"));
    // Saved again while a step comes: the step waits for the new one.
    let slow = r#"import time, venclave
time.sleep(2)
@venclave.on("before")
def before(step): return "never" if step["name"] == "Write" else None"#;
    fs::remove_file(r.home.join("plugins/Guard/index.lua")).unwrap();
    rig::plugin(&r.home, "Guard", "index.py", slow, ON);
    until("the restart", || r.seen.news.lock().plugins.iter().any(|p| p.name == "Guard" && p.starting).then_some(()));
    assert!(
        result(&r.turn(&id, "write", &[r.write("c.txt", "x"), Text("ok")], None)).0.contains("Guard: never")
            && !r.exists("c.txt")
    );
    // One that can't even start stops every step.
    rig::plugin(&r.home, "Guard", "index.py", "nonsense(", ON);
    r.seen.error("Guard");
    assert!(
        result(&r.turn(&id, "write", &[r.write("c.txt", "x"), Text("ok")], None)).0.contains("isn't working")
            && !r.exists("c.txt")
    );
    // Off is off.
    r.seen.turn("Guard", false);
    r.turn(&id, "write", &[r.write("d.txt", "x"), Text("ok")], None);
    assert!(r.exists("d.txt"));
}

#[test]
fn tools_in_every_language() {
    let js = r#"module.exports = { async start({ venclave }) { await venclave.tool('greet', 'Greets', { name: 'text?' }, async i => await venclave.setting('word') + ' ' + i.name); } };"#;
    let ts = r#"type V = any; enum E { A = 'typed' } module.exports = { async start({ venclave }: { venclave: V }) { await venclave.tool('typed', 'Types', {}, (): string => E.A); await venclave.theme({ accent: '#112233' }); } };"#;
    let r = rig(&[
        (
            "LuaOne",
            "index.lua",
            r#"venclave.tool("add_up", "Adds", {a="number", b="number"}, function(i) venclave.set("n", (venclave.get("n") or 0) + 1) return "sum " .. (i.a + i.b) .. " " .. venclave.get("n") end)"#,
            ON,
        ),
        ("JsOne", "index.js", js, r#"{"defaultEnabled":true,"settings":{"word":{"type":"text","default":"hey"}}}"#),
        ("TsOne", "index.ts", ts, ON),
        ("Nosy", "index.lua", r#"venclave.tool("x", "x", {}, print)"#, r#"{"defaultEnabled":true,"uses":["notify"]}"#),
        (
            "Lost",
            "index.lua",
            r#"assert(io == nil and require == nil and load == nil and debug == nil and package == nil and os.execute == nil and os.remove == nil)"#,
            ON,
        ),
    ]);
    let id = r.chat(Mode::Ask);
    for p in ["LuaOne", "JsOne", "TsOne", "Lost"] {
        r.seen.ready(p);
    }
    assert!(r.seen.error("Nosy").contains("uses"));
    until("the colour", || (r.seen.news.lock().theme.get(&Shade::Accent) == Some(&Color(0x112233))).then_some(()));
    let said = |name: &'static str, input: Value| result(&r.turn(&id, "go", &[Use(name, input), Text("ok")], None)).0;
    assert_eq!(said("mcp__plugins__add_up", json!({"a": 2, "b": 3})), "sum 5 1");
    assert_eq!(said("mcp__plugins__greet", json!({"name": "you"})), "hey you");
    assert_eq!(said("mcp__plugins__typed", json!({})), "typed");
    let set = |value| r.seen.core.tell(Command::Set { plugin: "JsOne".into(), key: "word".into(), value });
    set(json!(5));
    r.seen.toast("must be text");
    set(json!("yo"));
    until("the setting", || {
        r.seen.news.lock().plugins.iter().any(|p| p.name == "JsOne" && p.settings["word"].1 == "yo").then_some(())
    });
    r.seen.turn("Dice", true);
    r.seen.ready("JsOne");
    r.seen.ready("Dice");
    assert_eq!(said("mcp__plugins__greet", json!({"name": "you"})), "yo you");
    let dice = said("mcp__plugins__roll_dice", json!({"count": 2, "sides": 6}));
    assert!(dice.split(", ").filter(|d| (1..=6).contains(&d.parse::<i32>().unwrap_or(0))).count() == 2, "{dice}");
}

#[test]
#[ignore = "needs the Blood compiler"]
fn blood() {
    let src = r#"namespace plugin
@export("start") pub fn start() { provide { venclave.Claude } { venclave.tool("echo_it", "Echoes", "word: text") } }
@export("tool") pub fn tool(_id: i32) { provide { venclave.Claude } { venclave.reply("blood says ${venclave.event("input.word")}") } }
"#;
    let r = rig(&[("BloodOne", "index.blood", src, ON)]);
    let end = Instant::now() + Duration::from_secs(170);
    while r.seen.news.lock().plugins.iter().any(|p| p.name == "BloodOne" && p.starting) && Instant::now() < end {
        thread::sleep(Duration::from_millis(200));
    }
    r.seen.ready("BloodOne");
    let id = r.chat(Mode::Ask);
    assert_eq!(
        result(&r.turn(&id, "go", &[Use("mcp__plugins__echo_it", json!({"word": "hi"})), Text("ok")], None)).0,
        "blood says hi"
    );
}

#[test]
fn damage_is_survived() {
    // A half-written line, a plugins.json with a mistake, a session Claude Code no longer has, a list that can't be written.
    let r = rig_with(
        &[],
        |home| {
            fs::create_dir_all(home.join("threads")).unwrap();
            let cwd = home.join("work dir é");
            fs::write(home.join("threads.json"), json!([{"id": "old", "title": "Old", "cwd": cwd, "engine": "fake", "model": "stand-in", "mode": "default", "session": "3fc7c110-1082-46c4-bd2c-d243e93cbf70", "updated": 5}]).to_string()).unwrap();
            fs::write(home.join("threads/old.jsonl"), "{\"t\":\"user\",\"text\":\"before\"}\n{\"t\":\"text\",\"te")
                .unwrap();
            fs::write(home.join("plugins.json"), "{\"Dice\": true,}").unwrap();
        },
        None,
    );
    assert!(r.home.join("plugins.json.damaged").exists());
    r.seen.toast("plugins.json was damaged");
    assert_eq!(r.seen.items("old").len(), 1);
    let got = r.turn("old", "go on", &[Text("yes")], None);
    assert!(
        got.iter().any(|i| matches!(i, Item::Note { error: false, .. }))
            && got.last() == Some(&Item::Text { text: "yes".into() }),
        "{got:?}"
    );
    assert_eq!(got.iter().filter(|i| matches!(i, Item::User { .. })).count(), 1);
    let list = r.home.join("threads.json");
    let mut p = fs::metadata(&list).unwrap().permissions();
    p.set_readonly(true);
    fs::set_permissions(&list, p.clone()).unwrap();
    assert_eq!(
        r.turn("old", "and on", &[Text("still here")], None).last(),
        Some(&Item::Text { text: "still here".into() })
    );
    r.seen.toast("could not be saved");
    #[allow(clippy::permissions_set_readonly_false)]
    p.set_readonly(false);
    fs::set_permissions(&list, p).unwrap();
}

#[test]
fn safe_steps() {
    let r = rig(&[]);
    let shared = Arc::new(|_| {});
    let home = r.home.join("alone");
    fs::create_dir_all(&home).unwrap();
    let bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("plugins");
    let plugins = harness::plugins::Plugins::open(&home, bundled, shared, || {}).unwrap();
    let stops = |c: &str| {
        plugins
            .before(harness::plugins::Step { name: "Bash".into(), input: json!({"command": c}), cwd: String::new() })
            .is_err()
    };
    for c in [
        "git push --force",
        "git push -f origin x",
        "git -C a push origin --force-with-lease",
        "git reset --hard HEAD~1",
        "git clean -fdx",
        "rm -rf /",
        "rm -rf /*",
        "rm -rf ~",
        "rm -rf ~/",
        "rm -fr \"$HOME\"",
        "cd x && rm -r *",
        "rm -rf /c/",
        "rm -rf C:\\",
        "Remove-Item -Recurse -Force C:\\",
        "rd /s /q C:\\",
        "sudo rm -rf --no-preserve-root /",
        "Format-Volume -DriveLetter D",
    ] {
        assert!(stops(c), "let through: {c}");
    }
    for c in [
        "git push origin main",
        "git push origin my-fix",
        "git reset HEAD a.txt",
        "rm -rf build",
        "rm -rf ./node_modules",
        "rm a.txt",
        "echo hi",
        "git log --format=%h",
        "npm run format",
        "rm -rf /c/work/tmp",
    ] {
        assert!(!stops(c), "stopped: {c}");
    }
}

/// A server elsewhere gets its key and nothing of the user's, and the key is in no command line.
#[test]
fn a_server_with_a_key() {
    let prepare = |home: &Path| {
        let config: Value = serde_json::from_str(&fs::read_to_string(home.join("config.json")).unwrap()).unwrap();
        let far = json!({"id": "far", "name": "Far", "url": config["local"][0]["url"], "key": "FAR_TEST_KEY",
            "models": [{"id": "far-one[1m]", "name": "Far One"}]});
        let all = json!({"local": [], "remote": [far], "keys": home.join("keys")});
        fs::write(home.join("config.json"), all.to_string()).unwrap();
    };
    let guard = r#"venclave.on("before", function(s)
        if (s.input.command or ""):find("forbidden") then return "not this one" end end)"#;
    let r = rig_with(&[("Guard", "index.lua", guard, ON)], prepare, None);
    r.seen.ready("Guard");
    let on = Choice { engine: "far".into(), model: "far-one[1m]".into(), ..Default::default() };
    let id = r.seen.create(Some(r.work.clone()), on, "hello".into());
    r.seen.quiet(&id);
    let why = format!("{:?}", r.seen.items(&id).last());
    assert!(why.contains("Far needs an API key") && why.contains("FAR_TEST_KEY=") && r.requests().is_empty(), "{why}");
    // Put there while it runs, among others.
    fs::write(r.home.join("keys"), "OTHER=no\r\nFAR_TEST_KEY_2=no\r\nexport FAR_TEST_KEY = \"secret-9\"\r\n").unwrap();
    let got = r.turn(&id, "again", &[Text("hi")], None);
    assert_eq!(got.last(), Some(&Item::Text { text: "hi".into() }), "{got:?}");
    // The model can't get at it: it would be in the chat, and go on to whoever answers there next.
    let got = r.turn(&id, "leak", &[bash("printenv | sort; echo end-$HOME"), Text("hi")], Some(true));
    assert!(result(&got).0.contains("end-") && !format!("{got:?}").contains("secret-9"), "{got:?}");
    // Hiding it must not change what the modes mean, nor what the plugins may stop.
    let go = |mode: Mode| {
        let on = Choice { engine: "far".into(), model: "far-one[1m]".into(), mode, ..Default::default() };
        r.seen.core.tell(Command::Change(id.clone(), on));
    };
    go(Mode::Bypass);
    r.turn(&id, "free", &[r.write("free.txt", "x"), bash("echo x > free2.txt"), Text("hi")], None);
    assert!(r.exists("free.txt") && r.exists("free2.txt"));
    let got = r.turn(&id, "guard", &[bash("echo forbidden > no.txt"), Text("hi")], None);
    assert!(result(&got).0.contains("not this one") && !r.exists("no.txt"), "{got:?}");
    go(Mode::Edit);
    r.turn(&id, "edit", &[r.write("edit.txt", "x"), Text("hi")], None);
    r.turn(&id, "outside", &[r.write("../outside.txt", "x"), Text("hi")], Some(false));
    r.turn(&id, "hidden", &[r.write(".git/hooks/pre-commit", "x"), Text("hi")], Some(false));
    assert!(!r.exists(".git"));
    r.turn(&id, "command", &[bash("echo x > asked.txt"), Text("hi")], Some(false));
    assert!(r.exists("edit.txt") && !r.exists("../outside.txt") && !r.exists("asked.txt"));
    go(Mode::Plan);
    let got = r.turn(&id, "plan", &[r.write("plan.txt", "x"), Text("hi")], None);
    assert!(result(&got).1 && !r.exists("plan.txt"), "{got:?}");
    let auth = r.auth.lock().unwrap().clone();
    assert!(!auth.is_empty() && auth.iter().all(|a| a.ends_with("secret-9")), "{auth:?}");
}
