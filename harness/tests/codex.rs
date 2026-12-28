//! The harness with a pretend `codex app-server`. Nothing goes to OpenAI.
//! `cargo test --test codex -- --ignored` sends one short message to the real one.
mod rig;

use harness::schema::*;
use rig::{Seen, clean, until};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

const GUARD: &str = r#"
venclave.on("before", function(s)
  if (s.input.command or ""):find("force") then return "too dangerous" end
  if s.name == "mcp__plugins__add" and s.input.a == 13 then return "unlucky" end
  if s.name == "mcp__plugins__add" and s.input.a == 7 then return { input = { a = 8, b = 3 } } end
  if (s.input.command or ""):find("other") then return { input = { command = "x" } } end
end)
venclave.on("after", function(s) if s.name == "mcp__plugins__add" and s.input.a == 8 then return "seen" end end)
venclave.tool("add", "Adds", { a = "number", b = "number" }, function(i) return i.a + i.b end)
"#;

struct Rig {
    seen: Seen,
    home: PathBuf,
}
impl Drop for Rig {
    fn drop(&mut self) {
        self.seen.core.close();
        clean(&self.home);
    }
}

fn rig() -> Rig {
    let home = rig::folder();
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/pretend/codex.js");
    let start = format!("@set PRETEND_LOG={}\r\n@node \"{}\" %*\r\n", home.join("log").display(), script.display());
    fs::write(home.join("codex.cmd"), start).unwrap();
    fs::write(home.join("config.json"), json!({"codex": home.join("codex.cmd"), "local": []}).to_string()).unwrap();
    rig::plugin(&home, "Guard", "index.lua", GUARD, r#"{"defaultEnabled":true}"#);
    let seen = Seen::open(&home, None, None);
    seen.ready("Guard");
    until("the models", || {
        seen.news.lock().engines.iter().any(|e| e.id == "codex" && !e.models.is_empty()).then_some(())
    });
    Rig { seen, home }
}
fn on(mode: Mode) -> Choice {
    Choice { engine: "codex".into(), model: "gpt-x".into(), mode, effort: Effort::Max }
}

impl Rig {
    fn chat(&self, mode: Mode, text: &str) -> String {
        self.seen.create(Some(self.home.clone()), on(mode), text.into())
    }
    fn done(&self, mode: Mode, text: &str) -> Vec<Item> {
        let id = self.chat(mode, text);
        self.seen.quiet(&id);
        self.seen.items(&id)
    }
    /// What the pretend Codex was told.
    fn told(&self, method: &str) -> Vec<Value> {
        let all = fs::read_to_string(self.home.join("log")).unwrap_or_default();
        let all = all.lines().map(|l| serde_json::from_str::<Value>(l).unwrap());
        all.filter(|m| m["method"] == method).map(|m| m["params"].clone()).collect()
    }
}
fn results(items: &[Item]) -> Vec<(String, bool)> {
    items
        .iter()
        .filter_map(|i| if let Item::Result { text, error, .. } = i { Some((text.clone(), *error)) } else { None })
        .collect()
}
fn says(items: &[Item], what: &str) -> bool {
    items.iter().any(|i| matches!(i, Item::Note { text, error: true } if text.contains(what)))
}

#[test]
fn it_answers_thinks_and_uses_tools() {
    let r = rig();
    let models = r.seen.news.lock().engines.iter().find(|e| e.id == "codex").unwrap().models.clone();
    assert_eq!(models.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["GPT-X"]);
    let id = r.chat(Mode::Ask, "tool");
    r.seen.quiet(&id);
    let items = r.seen.items(&id);
    assert!(items.contains(&Item::Thought { text: "**Plan**\n\nlook first".into() }), "{items:?}");
    assert_eq!((results(&items), r.seen.news.lock().thinks.as_str()), (vec![("5".into(), false)], "**Plan**"));
    assert_eq!(items.last(), Some(&Item::Text { text: "done".into() }));
    assert!(!format!("{items:?}").contains("a helper speaks"));
    assert_eq!(r.seen.news.lock().chats[0].context, 0.5);
    let (start, turn) = (&r.told("thread/start")[0], &r.told("turn/start")[0]);
    assert_eq!((&start["dynamicTools"][0]["name"], &start["sandbox"]), (&json!("add"), &json!("workspace-write")));
    assert_eq!(turn["effort"], "high", "the most this model can do");
    // Again in the same conversation, also after a change.
    r.seen.core.tell(Command::Change(id.clone(), on(Mode::Plan)));
    r.seen.send(&id, "more");
    r.seen.quiet(&id);
    let again = &r.told("thread/resume")[0];
    assert_eq!((&again["threadId"], &again["sandbox"]), (&json!("t1"), &json!("read-only")));
}

#[test]
fn steps_are_guarded_and_asked_for() {
    let r = rig();
    // Whatever the mode, the plugins come first.
    let stopped = r.done(Mode::Bypass, "push");
    assert!(says(&stopped, "too dangerous") && results(&stopped) == [("not allowed".into(), true)], "{stopped:?}");
    assert_eq!(results(&r.done(Mode::Bypass, "run")), [("ran echo hi".into(), false)]);
    assert_eq!(results(&r.done(Mode::Plan, "run")), [("not allowed".into(), true)]);
    assert_eq!(results(&r.done(Mode::Edit, "patch")), [("".into(), false), ("".into(), false)]);
    // A tool of a plugin is a step like any other.
    assert_eq!(results(&r.done(Mode::Bypass, "tool 13")), [("Guard: unlucky".into(), true)]);
    assert_eq!(results(&r.done(Mode::Bypass, "tool 7")), [("11\n\nGuard: seen".into(), false)]);
    for (mode, text, name, yes, result) in [
        // "Freely" means in the chat's folder.
        (Mode::Edit, "patch far", "Edit", false, "not allowed"),
        (Mode::Edit, "patch sneaky", "Edit", false, "not allowed"),
        (Mode::Edit, "patch hidden", "Edit", false, "not allowed"),
        (Mode::Ask, "run", "PowerShell", true, "ran echo hi"),
        (Mode::Edit, "run", "PowerShell", false, "not allowed"),
        (Mode::Ask, "patch", "Edit", false, "not allowed"),
    ] {
        let id = r.chat(mode, text);
        let ask = r.seen.asked(&id);
        assert_eq!(ask.name, name);
        r.seen.core.tell(Command::Answer { chat: id.clone(), ask: ask.id, yes });
        r.seen.quiet(&id);
        assert_eq!(results(&r.seen.items(&id))[0], (result.into(), !yes));
        assert!(r.seen.asks(&id).is_empty());
    }
    let id = r.chat(Mode::Ask, "server");
    let ask = r.seen.asked(&id);
    assert_eq!((ask.name.as_str(), &ask.input["asks"]), ("mcp__s", &json!("sure?")));
    r.seen.core.tell(Command::Answer { chat: id.clone(), ask: ask.id, yes: true });
    r.seen.quiet(&id);
    let log = fs::read_to_string(r.home.join("log")).unwrap();
    assert!(log.lines().any(|l| l.contains(r#"{"server""#) && l.contains(r#""action":"accept""#)), "{log}");
}

#[test]
fn it_stops_fails_and_forgets() {
    let r = rig();
    let id = r.chat(Mode::Ask, "wait");
    until("the turn", || (!r.told("turn/start").is_empty()).then_some(()));
    r.seen.core.tell(Command::Stop(id.clone()));
    r.seen.quiet(&id);
    assert_eq!(r.told("turn/interrupt").len(), 1);
    // Stopped while it asks.
    r.seen.send(&id, "run");
    r.seen.asked(&id);
    r.seen.core.tell(Command::Stop(id.clone()));
    r.seen.quiet(&id);
    assert!(r.seen.asks(&id).is_empty());
    for (text, why) in [("fail", "out of messages"), ("crash", "Codex ended (code 3)")] {
        r.seen.send(&id, text);
        r.seen.quiet(&id);
        assert!(says(&r.seen.items(&id), why), "{:?}", r.seen.items(&id));
    }
    fs::write(r.home.join("log.lost"), "").unwrap();
    r.seen.send(&id, "still there?");
    r.seen.quiet(&id);
    let items = r.seen.items(&id);
    assert!(matches!(items.last(), Some(Item::Text { text }) if text == "done"), "{items:?}");
    assert!(items.iter().any(|i| matches!(i, Item::Note { text, .. } if text.contains("no longer there"))));
    // Another agent has another memory.
    r.seen.core.tell(Command::Change(id.clone(), Choice::default()));
    assert!(matches!(r.seen.items(&id).last(), Some(Item::Note { text, .. }) if text.contains("another agent")));
    assert_eq!(r.seen.news.lock().chats[0].session, None);
}

#[test]
#[ignore = "sends one message to OpenAI with the user's sign-in"]
fn the_real_one() {
    let home = rig::folder();
    fs::create_dir_all(home.join("work")).unwrap();
    rig::plugin(&home, "Guard", "index.lua", GUARD, r#"{"defaultEnabled":true}"#);
    let seen = Seen::open(&home, None, None);
    seen.ready("Guard");
    let known = || seen.news.lock().engines.iter().find(|e| e.id == "codex").and_then(|e| e.models.first().cloned());
    let model = until("the models", known).id;
    let on = Choice { engine: "codex".into(), model, mode: Mode::Bypass, effort: Effort::Low };
    let ask = "Use the add tool for 20 + 22, then run the shell command: echo --force. Then say what each gave.";
    let id = seen.create(Some(home.join("work")), on, ask.into());
    until("an answer", || (!seen.working(&id)).then_some(()));
    let items = seen.items(&id);
    println!("{items:#?}");
    assert!(results(&items).contains(&("42".into(), false)) && says(&items, "too dangerous"));
    seen.core.close();
    clean(&home);
}
