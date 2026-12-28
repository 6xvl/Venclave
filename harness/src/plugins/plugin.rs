//! One start of one plugin. It is never started twice: a change, a setting or a crash makes a new one.
use super::{Shared, calls::Caller, host::Do, run, run::Runner, saved::Saved};
use crate::{
    base::store,
    chats::Out,
    schema::{About, Language, PluginView, Theme, Tool},
};
use parking_lot::{Condvar, Mutex};
use serde_json::Value;
use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering::Relaxed},
        mpsc::Sender,
    },
    thread,
    time::{Duration, Instant},
};

const START: Duration = Duration::from_secs(20);
/// A first start can include compiling.
const READY: Duration = Duration::from_secs(200);

pub type Ending = thread::JoinHandle<()>;

#[derive(Clone)]
enum State {
    Off,
    Starting,
    On(Arc<Runner>),
    /// It ran and broke. The host decides what happens now.
    Broken,
    Failed(String),
}

pub struct Plugin {
    pub name: String,
    pub file: PathBuf,
    language: Language,
    pub seen: String,
    pub about: About,
    pub saved: Saved,
    pub on: bool,
    state: Mutex<State>,
    changed: Condvar,
    /// It is off, but may still save something.
    leaving: AtomicBool,
    /// Its start, as long as nobody waits for it.
    starting: Mutex<Option<Ending>>,
    tools: Mutex<Vec<Tool>>,
    theme: Mutex<Theme>,
}

impl Plugin {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        home: &Path,
        name: String,
        file: PathBuf,
        language: Language,
        seen: String,
        about: About,
        on: bool,
        bad: Option<String>,
    ) -> Arc<Plugin> {
        let saved = Saved::new(&home.join("data"), &name, about.settings.clone());
        let state = Mutex::new(match bad {
            Some(e) => State::Failed(e),
            None if on => State::Starting,
            None => State::Off,
        });
        let (changed, leaving, starting, tools, theme) = Default::default();
        Arc::new(Plugin {
            name,
            file,
            language,
            seen,
            about,
            saved,
            on,
            state,
            changed,
            leaving,
            starting,
            tools,
            theme,
        })
    }

    pub fn start(
        self: &Arc<Self>,
        after: Option<Ending>,
        home: &Path,
        shared: Arc<Shared>,
        host: Sender<Do>,
        out: Out,
    ) {
        if !matches!(*self.state.lock(), State::Starting) {
            // Whoever comes next still has to wait for the one before.
            *self.starting.lock() = after;
            return;
        }
        let (me, home) = (self.clone(), home.to_path_buf());
        let start = thread::spawn(move || {
            // Never two of them at once: they have the same files.
            after.map(|t| t.join());
            if !me.alive() {
                return;
            }
            let caller = Caller { plugin: Arc::downgrade(&me), shared, host: host.clone(), out };
            let (weak, tell) = (Arc::downgrade(&me), host.clone());
            let broke = move |why: String| {
                if let Some(p) = weak.upgrade() {
                    p.broke(why, &tell);
                }
            };
            let run = catch_unwind(AssertUnwindSafe(|| {
                let r = run::start(&me.name, &me.file, me.language, &home, Arc::new(caller), broke)?;
                r.ask("start", Value::Null, START).map(|_| r)
            }));
            let next = match run.unwrap_or_else(|_| Err("it could not be started".into())) {
                Ok(r) => State::On(Arc::new(r)),
                Err(e) => State::Failed(e),
            };
            store::log(&match &next {
                State::Failed(e) => format!("{}: failed: {e}", me.name),
                _ => format!("{}: started", me.name),
            });
            let ready = if let State::On(r) = &next { Some(r.clone()) } else { None };
            if let (None, Some(r)) = (me.move_on(next, |now| matches!(now, State::Starting)), ready) {
                r.stop(); // turned off just now: it still gets to say goodbye
            }
            let _ = host.send(Do::Show);
        });
        *self.starting.lock() = Some(start);
    }

    /// Changes the state if the present one allows it.
    fn move_on(&self, next: State, from: impl Fn(&State) -> bool) -> Option<State> {
        let mut s = self.state.lock();
        if !from(&s) {
            return None;
        }
        if !matches!(next, State::On(_) | State::Starting) {
            self.tools.lock().clear();
        }
        let was = std::mem::replace(&mut *s, next);
        self.changed.notify_all();
        Some(was)
    }
    fn broke(self: &Arc<Self>, why: String, host: &Sender<Do>) {
        if self.move_on(State::Broken, |s| matches!(s, State::On(_))).is_some() {
            store::log(&format!("{}: broke: {why}", self.name));
            let _ = host.send(Do::Broke(self.clone(), why));
        }
    }
    pub fn give_up(&self, why: String) {
        self.move_on(State::Failed(why), |s| matches!(s, State::Broken));
    }
    /// It no longer counts at once. The end of all it still does can be waited for.
    pub fn stop(self: &Arc<Self>) -> Ending {
        self.theme.lock().clear();
        let (was, start, me) = (self.move_on(State::Off, |_| true), self.starting.lock().take(), self.clone());
        self.leaving.store(true, Relaxed);
        thread::spawn(move || {
            start.map(|t| t.join());
            if let Some(State::On(r)) = was {
                r.stop();
            }
            me.leaving.store(false, Relaxed);
        })
    }

    /// Its runner, once it has started.
    pub fn ready(&self) -> Result<Arc<Runner>, String> {
        let end = Instant::now() + READY;
        let mut s = self.state.lock();
        loop {
            match &*s {
                State::On(r) => return Ok(r.clone()),
                State::Failed(e) => return Err(e.clone()),
                State::Off => return Err("it was turned off".into()),
                State::Starting | State::Broken => {}
            }
            if self.changed.wait_until(&mut s, end).timed_out() {
                return Err("it is still starting".into());
            }
        }
    }
    pub fn runner(&self) -> Option<Arc<Runner>> {
        if let State::On(r) = &*self.state.lock() { Some(r.clone()) } else { None }
    }
    pub fn leaving(&self) -> bool {
        self.leaving.load(Relaxed)
    }
    pub fn alive(&self) -> bool {
        matches!(*self.state.lock(), State::Starting | State::On(_))
    }

    pub fn tools(&self) -> Vec<Tool> {
        self.tools.lock().clone()
    }
    pub fn offer(&self, t: Tool) {
        let mut tools = self.tools.lock();
        tools.retain(|x| x.name != t.name);
        tools.push(t);
    }
    pub fn theme(&self) -> Theme {
        self.theme.lock().clone()
    }
    pub fn paint(&self, t: Theme) {
        *self.theme.lock() = t;
    }

    pub fn view(&self) -> PluginView {
        let (starting, error) = match &*self.state.lock() {
            State::Starting | State::Broken => (true, None),
            State::Failed(e) => (false, Some(e.clone())),
            _ => (false, None),
        };
        PluginView {
            name: self.name.clone(),
            language: self.language,
            description: self.about.description.clone(),
            on: self.on,
            starting,
            error,
            tools: self.tools().into_iter().map(|t| t.name).collect(),
            settings: self.saved.all(),
        }
    }
}
