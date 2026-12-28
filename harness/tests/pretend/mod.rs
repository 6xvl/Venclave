//! An engine that only pretends, for tests: fast, and as badly behaved as the message asks for.
use harness::{
    engines::{Engine, Event, Host, Prompt, Run},
    schema::*,
};
use serde_json::json;
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc::{Receiver, Sender, channel},
    },
    thread,
    time::Duration,
};

static STILLBORN: AtomicBool = AtomicBool::new(false);

pub struct Pretend;

pub fn choice() -> Choice {
    Choice { engine: "pretend".into(), model: "one".into(), ..Default::default() }
}

struct Running {
    to: Sender<String>,
    answers: Sender<bool>,
    stop: Arc<AtomicBool>,
    dead: Arc<AtomicBool>,
}

impl Engine for Pretend {
    fn view(&self) -> EngineView {
        let models = vec![Model { id: "one".into(), name: "One".into(), older: false }];
        EngineView { id: "pretend".into(), name: "Pretend".into(), models, effort: true }
    }
    fn start(&self, _: &Chat, host: Host) -> Result<Box<dyn Run>, String> {
        let ((to, from), (answers, answered)) = (channel::<String>(), channel());
        let (stop, dead) = <(Arc<AtomicBool>, Arc<AtomicBool>)>::default();
        let (s, d) = (stop.clone(), dead.clone());
        thread::spawn(move || {
            (host.tell)(Event::Session("s".into()));
            for text in from {
                let tell = |e| {
                    if !d.load(SeqCst) {
                        (host.tell)(e)
                    }
                };
                // It ends before it begins with the message; the next engine is well.
                if text.contains("stillborn") && !STILLBORN.swap(true, SeqCst) || text.contains("never lives") {
                    tell(Event::Gone("stillborn".into()));
                    return;
                }
                if !play(&text, &tell, &s, &answered) {
                    tell(Event::Gone("it crashed".into()));
                    break;
                }
                s.store(false, SeqCst);
                let last = text.contains("and ends");
                tell(Event::End(last.then(|| "an error".into())));
                if last {
                    thread::sleep(Duration::from_millis(30));
                    return tell(Event::Gone("it ended".into()));
                }
            }
            // Like a real one: closed or killed, it still speaks once more, when nobody listens any longer.
            thread::sleep(Duration::from_millis(2));
            (host.tell)(Event::Delta("late".into()));
            (host.tell)(Event::Gone("closed".into()));
        });
        Ok(Box::new(Running { to, answers, stop, dead }))
    }
}

/// False: it crashed.
fn play(text: &str, tell: &dyn Fn(Event), stop: &AtomicBool, answered: &Receiver<bool>) -> bool {
    let nap = |ms| thread::sleep(Duration::from_millis(ms));
    let stopped = || stop.load(SeqCst);
    if text.contains("hang") {
        loop {
            nap(50);
        }
    }
    let words = if text.contains("long") { 400 } else { 5 };
    for i in 0..words {
        if stopped() {
            return true;
        }
        tell(Event::Delta(format!("w{i} ")));
        nap(if words > 5 { 5 } else { 0 });
        if text.contains("crash") && i == 2 {
            return false;
        }
    }
    tell(Event::Item(Item::Text { text: format!("answer to {text}") }));
    tell(Event::Item(Item::Step { id: format!("step {text}"), name: "Bash".into(), input: json!({"command": "x"}) }));
    if text.contains("ask") {
        while answered.try_recv().is_ok() {}
        tell(Event::Ask(Ask { id: format!("ask {text}"), name: "Bash".into(), input: json!({"command": "x"}) }));
        while !stopped() && answered.recv_timeout(Duration::from_millis(5)).is_err() {}
    }
    tell(Event::Item(Item::Result { id: format!("step {text}"), text: "done".into(), error: false }));
    true
}

impl Run for Running {
    fn send(&self, prompt: &Prompt) {
        assert!(!prompt.text.contains("break Venclave"), "a mistake inside the harness");
        let _ = self.to.send(prompt.text.clone());
    }
    fn interrupt(&self) {
        self.stop.store(true, SeqCst);
    }
    fn answer(&self, _: &Ask, yes: bool) {
        let _ = self.answers.send(yes);
    }
    fn kill(&self) {
        self.dead.store(true, SeqCst);
        self.stop.store(true, SeqCst);
    }
}
