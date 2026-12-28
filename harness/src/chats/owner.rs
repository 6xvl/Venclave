//! The one thread that owns the chats. A chat is resting or in a turn; a turn begins with the plugins seeing the
//! message, goes on when it was sent to the engine, and is over when the engine says so or is gone.
use super::{Do, Late, Out, files::Files};
use crate::{
    base::store,
    engines::{Engine, Event, Host, Prompt, Run},
    plugins::Plugins,
    schema::{Ask, Chat, Choice, Command, EngineView, Inbox, Item, Message, News},
};
use std::{
    collections::HashMap,
    panic::{AssertUnwindSafe, catch_unwind},
    path::PathBuf,
    sync::{
        Arc,
        mpsc::{Receiver, RecvTimeoutError, Sender},
    },
    thread,
    time::{Duration, Instant},
};

const STOP: Duration = Duration::from_secs(5);
/// A long wait is looked at in between: the clock can be set, and the PC can sleep.
const NAP: Duration = Duration::from_secs(60);

struct Turn {
    id: u64,
    /// What went to the engine. Until then the plugins still look at it, and it is the first of the chat's `unsent`.
    sent: Option<Prompt>,
    /// The engine has begun to work on it.
    begun: bool,
    /// It was sent once more, to a new engine.
    again: bool,
    stopping: bool,
}

/// What a chat has only while the harness runs.
#[derive(Default)]
struct Live {
    run: Option<(u64, Box<dyn Run>)>,
    /// The run was told about tools that have changed since.
    stale: bool,
    turn: Option<Turn>,
    last_turn: u64,
    typing: String,
    asks: Vec<Ask>,
}

pub struct Owner {
    files: Files,
    chats: Vec<Chat>,
    live: HashMap<String, Live>,
    engines: Vec<Arc<dyn Engine>>,
    plugins: Arc<Plugins>,
    out: Out,
    queue: Sender<Do>,
    idle: Duration,
    later: Vec<(Instant, Do)>,
    /// Runs and turns are numbered, and no number is used twice.
    number: u64,
}

impl Owner {
    pub fn new(
        files: Files,
        chats: Vec<Chat>,
        engines: Vec<Arc<dyn Engine>>,
        plugins: Arc<Plugins>,
        out: Out,
        queue: Sender<Do>,
        idle: Duration,
    ) -> Owner {
        Owner { files, chats, live: HashMap::new(), engines, plugins, out, queue, idle, later: vec![], number: 0 }
    }

    pub fn work(mut self, todo: Receiver<Do>) {
        self.begin();
        loop {
            let soonest = self.later.iter().enumerate().min_by_key(|(_, l)| l.0).map(|(i, l)| (i, l.0));
            let next = match soonest {
                None => todo.recv().map_err(|_| RecvTimeoutError::Disconnected),
                Some((_, at)) => todo.recv_timeout(at.saturating_duration_since(Instant::now())),
            };
            let next = match (next, soonest) {
                (Ok(d), _) => d,
                (Err(RecvTimeoutError::Timeout), Some((i, _))) => self.later.swap_remove(i).1,
                (Err(_), _) => return self.close(),
            };
            if let Do::Close(done) = next {
                self.close();
                let _ = done.send(());
                return;
            }
            // A mistake in here costs one chat its turn, never the others or the harness.
            let chat = next.chat().map(String::from);
            if catch_unwind(AssertUnwindSafe(|| self.handle(next))).is_err()
                && let Some(id) = chat
            {
                let _ = catch_unwind(AssertUnwindSafe(|| self.heal(&id)));
            }
        }
    }

    fn begin(&mut self) {
        for c in std::mem::take(&mut self.chats) {
            let (id, cut, unsent) = (c.id.clone(), c.working && !c.preparing, c.unsent.clone());
            self.chats.push(Chat { working: false, preparing: false, unsent: vec![], ..c });
            if cut {
                self.note(&id, "Venclave ended while this was running. Send a message to go on.", true);
                self.ended(&id, true);
            }
            for m in unsent {
                self.add(&id, Item::User { text: m.text, sent: None, files: m.files });
                self.note(&id, "Venclave ended before this was sent.", true);
            }
        }
        self.save();
        self.wake();
        self.show_engines();
        self.look();
    }
    fn heal(&mut self, id: &str) {
        if let Some((_, run)) = self.live.remove(id).and_then(|l| l.run) {
            run.kill();
        }
        self.give_back(id);
        if let Ok(c) = self.chat(id) {
            c.working = false;
        }
        self.ended(id, true);
        self.note(id, "Something went wrong inside Venclave, so this was stopped. Send a message to go on.", true);
        self.tell_asks(id);
        self.save();
    }
    /// What wasn't sent goes back to the user.
    fn give_back(&mut self, id: &str) {
        let unsent = self.chat(id).map(|c| std::mem::take(&mut c.unsent)).unwrap_or_default();
        // Each is put before what is in the box, so the last one goes first.
        for message in unsent.into_iter().rev() {
            (self.out)(News::Returned { chat: Some(id.into()), message });
        }
    }
    fn close(&mut self) {
        for (_, run) in self.live.drain().filter_map(|(_, l)| l.run) {
            run.kill();
        }
        // Chats that were at work stay marked, so that the next start can say so.
        let _ = self.files.save(&self.chats);
        self.plugins.close();
    }

    fn handle(&mut self, d: Do) {
        match d {
            Do::Command(c) => self.command(c),
            Do::Heard { chat, turn, sent, prompt } => self.heard(&chat, turn, sent, prompt),
            Do::Engine { chat, run, event } => {
                if self.live.get(&chat).and_then(|l| l.run.as_ref()).is_some_and(|r| r.0 == run) {
                    self.event(&chat, event);
                }
            }
            Do::Late { chat, turn, what } => self.late(&chat, turn, what),
            Do::Engines => self.show_engines(),
            Do::Wake => self.wake(),
            Do::Tools => {
                for l in self.live.values_mut() {
                    l.stale = true;
                    if l.turn.is_none() {
                        l.run = None;
                    }
                }
            }
            Do::Close(_) => {}
        }
    }

    fn command(&mut self, c: Command) {
        match c {
            Command::Open(id) => {
                let (typing, asks) = self.live.get(&id).map(|l| (l.typing.clone(), l.asks.clone())).unwrap_or_default();
                (self.out)(News::Opened { items: self.files.read(&id), chat: id, typing, asks });
            }
            Command::Send { chat, cwd, on, message } => {
                if let Err(why) = self.send(chat.as_deref(), cwd, on, &message) {
                    (self.out)(News::Returned { chat, message });
                    self.toast(why);
                }
            }
            Command::Change(id, on) => {
                if let Err(why) = self.change(&id, on) {
                    self.toast(why);
                }
                self.show();
            }
            Command::Answer { chat, ask, yes } => {
                let Some(l) = self.live.get_mut(&chat) else { return };
                let Some(i) = l.asks.iter().position(|a| a.id == ask) else { return };
                let ask = l.asks.remove(i);
                if let Some((_, r)) = &l.run {
                    r.answer(&ask, yes);
                }
                self.tell_asks(&chat);
            }
            Command::Stop(id) => self.stop(&id),
            Command::Remove(id) => {
                if let Some((_, r)) = self.live.remove(&id).and_then(|l| l.run) {
                    r.kill();
                }
                self.chats.retain(|c| c.id != id);
                self.files.remove(&id);
                self.save();
            }
            Command::Put(id, what) => {
                if let Ok(c) = self.chat(&id) {
                    c.put(what, store::now());
                    self.save();
                    self.wake();
                }
            }
            Command::Look => self.look(),
            Command::Turn { plugin, on } => self.plugins.turn(plugin, on),
            Command::Set { plugin, key, value } => self.plugins.set(plugin, key, value),
        }
    }

    // What goes out

    fn toast(&self, text: impl Into<String>) {
        (self.out)(News::Toast(text.into()));
    }
    fn show(&self) {
        let mut all = self.chats.clone();
        for c in &mut all {
            // The one the plugins look at right now is not waiting for anything.
            let turn = self.live.get(&c.id).and_then(|l| l.turn.as_ref());
            if turn.is_some_and(|t| t.sent.is_none()) && !c.unsent.is_empty() {
                c.unsent.remove(0);
            }
            c.inbox.asks = self.live.get(&c.id).is_some_and(|l| !l.asks.is_empty());
        }
        all.sort_by_key(|c| std::cmp::Reverse(c.moved()));
        (self.out)(News::Chats(all));
    }
    fn save(&self) {
        if let Err(e) = self.files.save(&self.chats) {
            self.toast(format!("The list of chats could not be saved: {e}"));
        }
        self.show();
    }
    fn add(&self, id: &str, item: Item) {
        if !self.chats.iter().any(|c| c.id == id) {
            return;
        }
        if let Err(e) = self.files.add(id, &item) {
            self.toast(format!("This chat could not be saved: {e}"));
        }
        (self.out)(News::Item(id.into(), item));
    }
    fn note(&self, id: &str, text: &str, error: bool) {
        self.add(id, Item::Note { text: text.into(), error });
    }
    fn tell_asks(&self, id: &str) {
        let asks = self.live.get(id).map(|l| l.asks.clone()).unwrap_or_default();
        (self.out)(News::Asks(id.into(), asks));
        self.show();
    }
    /// Snoozed chats come back at their time.
    fn wake(&mut self) {
        let now = store::now();
        let due: Vec<_> = self.chats.iter_mut().filter(|c| (1..=now).contains(&c.inbox.snoozed)).collect();
        let any = !due.is_empty();
        due.into_iter().for_each(|c| c.come_back(now));
        if any {
            self.save();
        }
        self.later.retain(|(_, d)| !matches!(d, Do::Wake));
        if let Some(next) = self.chats.iter().map(|c| c.inbox.snoozed).filter(|t| *t != 0).min() {
            let wait = Duration::from_millis(next.saturating_sub(now)).min(NAP);
            self.later.push((Instant::now() + wait, Do::Wake));
        }
    }
    /// A turn is over. A failure brings a snoozed chat back, an answer doesn't.
    fn ended(&mut self, id: &str, failed: bool) {
        let now = store::now();
        let Ok(c) = self.chat(id) else { return };
        (c.inbox.ended, c.inbox.failed) = (now, failed);
        if failed {
            c.come_back(now);
        }
    }
    fn show_engines(&self) {
        let all: Vec<EngineView> = self.engines.iter().map(|e| e.view()).collect();
        (self.out)(News::Engines(all));
    }
    fn look(&self) {
        for e in &self.engines {
            let (e, queue) = (e.clone(), self.queue.clone());
            thread::spawn(move || {
                e.look();
                let _ = queue.send(Do::Engines);
            });
        }
    }

    // The chats

    fn chat(&mut self, id: &str) -> Result<&mut Chat, String> {
        self.chats.iter_mut().find(|c| c.id == id).ok_or("there is no such chat".into())
    }
    fn engine(&self, on: &Choice) -> Result<Arc<dyn Engine>, String> {
        if on.model.is_empty() || on.model.starts_with('-') {
            return Err("choose a model".into());
        }
        let found = self.engines.iter().find(|e| e.view().id == on.engine);
        found.cloned().ok_or(format!("there is no engine {}", on.engine))
    }
    fn number(&mut self) -> u64 {
        self.number += 1;
        self.number
    }

    fn create(&mut self, cwd: Option<PathBuf>, on: Choice) -> Result<String, String> {
        self.engine(&on)?;
        let taken = |t: &u64| self.chats.iter().any(|c| c.id == format!("{t:x}"));
        let updated = (store::now()..).find(|t| !taken(t)).ok_or("no name is free")?;
        let id = format!("{updated:x}");
        let cwd = match cwd {
            Some(d) if d.is_absolute() && d.is_dir() => d,
            Some(d) => return Err(format!("that folder does not exist: {}", d.display())),
            None => self.files.scratch(&id).map_err(|e| e.to_string())?,
        };
        let title = String::new();
        let (session, context, working, unsent) = (None, 0., false, vec![]);
        self.chats.push(Chat {
            id: id.clone(),
            title,
            cwd,
            on,
            session,
            updated,
            context,
            working,
            preparing: false,
            unsent,
            inbox: Inbox::default(),
        });
        Ok(id)
    }
    /// The conversation goes on in a new run.
    fn change(&mut self, id: &str, on: Choice) -> Result<(), String> {
        let memory = self.engine(&on)?.memory();
        if let Some(l) = self.live.get_mut(id) {
            if l.turn.is_some() {
                return Err("wait until it is done, or stop it first".into());
            }
            l.run = None;
        }
        let before = self.chat(id)?.on.clone();
        let other = self.engine(&before).is_ok_and(|e| e.memory() != memory);
        let c = self.chat(id)?;
        c.on = on;
        if other && c.session.take().is_some() {
            c.context = 0.;
            self.note(id, "From here on another agent answers. It can't remember what was said before.", false);
        }
        self.save();
        Ok(())
    }

    fn send(&mut self, chat: Option<&str>, cwd: Option<PathBuf>, on: Choice, m: &Message) -> Result<(), String> {
        if m.is_empty() {
            return Err("there is nothing to send".into());
        }
        let id = match chat {
            Some(id) => id.to_string(),
            None => self.create(cwd, on)?,
        };
        let c = self.chat(&id)?;
        if c.title.is_empty() {
            c.title = m.text.trim().lines().next().unwrap_or("Files").chars().take(60).collect();
        }
        c.unsent.push(m.clone());
        c.come_back(store::now());
        if self.live.entry(id.clone()).or_default().turn.is_some() {
            self.save();
        } else {
            self.next(&id);
        }
        if chat.is_none() {
            (self.out)(News::Created(id));
        }
        Ok(())
    }

    // A turn

    /// Begins one with the first unsent message. The plugins see it first, and files are read: elsewhere, both can take
    /// their time.
    fn next(&mut self, id: &str) {
        let turn = self.number();
        let Ok(c) = self.chat(id) else { return };
        let Some(message) = c.unsent.first().cloned() else { return };
        c.updated = store::now();
        (c.working, c.preparing) = (true, true);
        let cwd = c.cwd.to_string_lossy().into_owned();
        let live = self.live.entry(id.into()).or_default();
        live.turn = Some(Turn { id: turn, sent: None, begun: false, stopping: false, again: false });
        live.last_turn = turn;
        self.save();
        let (plugins, queue, chat) = (self.plugins.clone(), self.queue.clone(), id.to_string());
        thread::spawn(move || {
            let look = || {
                let sent = plugins.message(&message.text, &cwd);
                let prompt = Prompt::load(&Message { text: sent.clone(), files: message.files.clone() });
                (sent, prompt)
            };
            let (sent, prompt) = catch_unwind(AssertUnwindSafe(look))
                .unwrap_or_else(|_| (message.text.clone(), Err("the message could not be prepared".into())));
            let _ = queue.send(Do::Heard { chat, turn, sent, prompt });
        });
    }

    fn heard(&mut self, id: &str, turn: u64, sent: String, prompt: Result<Prompt, String>) {
        if self.live.get(id).and_then(|l| l.turn.as_ref()).is_none_or(|t| t.id != turn) {
            return; // stopped or deleted meanwhile
        }
        let Ok(c) = self.chat(id) else { return };
        let Message { text, files } = c.unsent.remove(0);
        c.preparing = false;
        let sent = (sent != text).then_some(sent);
        self.add(id, Item::User { text, sent, files });
        if let Err(e) = prompt.and_then(|p| self.deliver(id, p)) {
            self.over(id, Some(e));
        }
        self.save();
    }

    fn deliver(&mut self, id: &str, prompt: Prompt) -> Result<(), String> {
        let chat = self.chat(id)?.clone();
        let run = self.number();
        let engine = self.engine(&chat.on)?;
        let live = self.live.entry(id.into()).or_default();
        if std::mem::take(&mut live.stale) {
            live.run = None;
        }
        if live.run.is_none() {
            let (queue, name) = (self.queue.clone(), chat.id.clone());
            let tell = Arc::new(move |event| {
                let _ = queue.send(Do::Engine { chat: name.clone(), run, event });
            });
            live.run = Some((run, engine.start(&chat, Host { plugins: self.plugins.clone(), tell })?));
        }
        if let (Some((_, r)), Some(t)) = (&live.run, &mut live.turn) {
            r.send(&prompt);
            t.sent = Some(prompt);
        }
        Ok(())
    }

    fn over(&mut self, id: &str, error: Option<String>) {
        let Some(l) = self.live.get_mut(id) else { return };
        let Some(turn) = l.turn.take() else { return };
        l.asks.clear();
        if l.stale {
            l.run = None;
        }
        // Cut off in the middle of a text: what is there stays.
        let typing = std::mem::take(&mut l.typing);
        if !typing.trim().is_empty() {
            self.add(id, Item::Text { text: typing });
        }
        self.ended(id, error.is_some());
        if let Some(e) = error {
            self.note(id, &e, true);
        }
        self.tell_asks(id);
        let Ok(c) = self.chat(id) else { return };
        c.updated = store::now();
        c.working = false;
        if c.unsent.is_empty() {
            self.save();
            self.remind(self.idle, id, turn.id, Late::Idle);
        } else {
            self.next(id);
        }
    }

    fn stop(&mut self, id: &str) {
        let Some(l) = self.live.get_mut(id) else { return };
        let Some(t) = &mut l.turn else { return };
        t.stopping = true;
        let (turn, sent, asks) = (t.id, t.sent.is_some(), std::mem::take(&mut l.asks));
        if let Some((_, r)) = l.run.as_ref().filter(|_| sent) {
            asks.iter().for_each(|a| r.answer(a, false));
            r.interrupt();
        }
        self.give_back(id);
        self.tell_asks(id);
        if sent {
            self.save();
            self.remind(STOP, id, turn, Late::Stop);
        } else {
            self.over(id, None);
        }
    }

    fn remind(&mut self, after: Duration, chat: &str, turn: u64, what: Late) {
        self.later.push((Instant::now() + after, Do::Late { chat: chat.into(), turn, what }));
    }
    fn late(&mut self, id: &str, turn: u64, what: Late) {
        let Some(l) = self.live.get_mut(id).filter(|l| l.last_turn == turn) else { return };
        match (what, l.turn.is_some()) {
            (Late::Stop, true) => {
                if let Some((_, r)) = l.run.take() {
                    r.kill();
                }
                self.over(id, None);
            }
            (Late::Idle, false) => l.run = None,
            _ => {}
        }
    }

    fn event(&mut self, id: &str, event: Event) {
        let Some(l) = self.live.get_mut(id) else { return };
        // A turn that wasn't sent yet has nothing to do with what the engine says.
        let turn = l.turn.as_mut().filter(|t| t.sent.is_some());
        let (sent, stopping) = (turn.is_some(), turn.as_ref().is_some_and(|t| t.stopping));
        if let (Some(t), Event::Delta(_) | Event::Thinks(_) | Event::Item(_) | Event::Ask(_)) = (turn, &event) {
            t.begun = true;
        }
        match event {
            Event::Session(s) => {
                if let Ok(c) = self.chat(id)
                    && c.session.as_ref() != Some(&s)
                {
                    c.session = Some(s);
                    self.save();
                }
            }
            Event::Changed => self.show_engines(),
            Event::Context(part) => {
                if let Ok(c) = self.chat(id) {
                    c.context = part;
                }
            }
            Event::Delta(t) => {
                l.typing.push_str(&t);
                (self.out)(News::Delta(id.into(), t));
            }
            Event::Thinks(t) => (self.out)(News::Thinks(id.into(), t)),
            Event::Item(i) => {
                if matches!(i, Item::Text { .. }) {
                    l.typing.clear();
                }
                self.add(id, i);
            }
            Event::Ask(ask) => {
                if stopping || !sent {
                    if let Some((_, r)) = &l.run {
                        r.answer(&ask, false);
                    }
                    return;
                }
                l.asks.push(ask);
                if let Ok(c) = self.chat(id) {
                    c.ask(store::now());
                }
                self.tell_asks(id);
            }
            Event::Withdrawn(ask) => {
                l.asks.retain(|a| a.id != ask);
                self.tell_asks(id);
            }
            Event::End(error) if sent => self.over(id, error.filter(|_| !stopping)),
            Event::End(_) => {}
            Event::Lost(why) => {
                l.run = None;
                if sent && !(!stopping && self.without_past(id)) {
                    self.over(id, (!stopping).then_some(why));
                }
            }
            Event::Gone(why) => {
                l.run = None;
                if sent && !(!stopping && self.once_more(id)) {
                    self.over(id, (!stopping).then_some(why));
                }
            }
        }
    }
    /// The engine ended before it began with the message, so nothing was done yet: a new one gets it.
    fn once_more(&mut self, id: &str) -> bool {
        let turn = self.live.get_mut(id).and_then(|l| l.turn.as_mut()).filter(|t| !t.begun && !t.again);
        let Some((t, prompt)) = turn.and_then(|t| t.sent.clone().map(|p| (t, p))) else { return false };
        t.again = true;
        self.deliver(id, prompt).is_ok()
    }
    /// The chat goes on without what was said before.
    fn without_past(&mut self, id: &str) -> bool {
        let prompt = self.live.get(id).and_then(|l| l.turn.as_ref()).and_then(|t| t.sent.clone());
        let had = self.chat(id).ok().and_then(|c| c.session.take());
        let (Some(prompt), Some(_)) = (prompt, had) else { return false };
        self.note(
            id,
            "The earlier part of this chat is no longer there for the agent, so it can't remember it.",
            false,
        );
        if let Err(e) = self.deliver(id, prompt) {
            self.over(id, Some(e));
        }
        true
    }
}
