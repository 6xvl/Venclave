//! What a window would know, for tests: it takes in the news and can wait for things.
#![allow(dead_code)]
use harness::{
    chats::{Core, Setup},
    engines::Engine,
    schema::*,
};
use parking_lot::Mutex;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Default)]
pub struct Known {
    pub chats: Vec<Chat>,
    pub engines: Vec<EngineView>,
    pub plugins: Vec<PluginView>,
    pub theme: Theme,
    /// As a window that has all chats open would show them.
    pub items: HashMap<String, Vec<Item>>,
    pub asks: HashMap<String, Vec<Ask>>,
    pub opened: usize,
    pub created: Vec<String>,
    pub returned: Vec<Message>,
    pub toasts: Vec<String>,
    pub deltas: usize,
    pub thinks: String,
}

pub struct Seen {
    pub core: Core,
    pub news: Arc<Mutex<Known>>,
}

pub fn folder() -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("venclave-harness-{}-{n}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir
}
pub fn clean(dir: &Path) {
    thread::sleep(Duration::from_millis(200));
    let _ = fs::remove_dir_all(dir);
}
pub fn plugin(home: &Path, name: &str, file: &str, body: &str, about: &str) {
    let dir = home.join("plugins").join(name);
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("plugin.json"), about).unwrap();
    fs::write(dir.join(file), body).unwrap();
}

#[track_caller]
pub fn until<T>(what: &str, mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + Duration::from_secs(40);
    while Instant::now() < end {
        if let Some(v) = f() {
            return v;
        }
        thread::sleep(Duration::from_millis(10));
    }
    panic!("waited too long for {what}");
}

impl Known {
    fn got(&mut self, n: News) {
        match n {
            News::Chats(c) => self.chats = c,
            News::Engines(e) => self.engines = e,
            News::Plugins(p, t) => (self.plugins, self.theme) = (p, t),
            News::Created(id) => self.created.push(id),
            News::Opened { chat, items, asks, .. } => {
                self.items.insert(chat.clone(), items);
                self.asks.insert(chat, asks);
                self.opened += 1;
            }
            News::Item(id, i) => self.items.entry(id).or_default().push(i),
            News::Delta(..) => self.deltas += 1,
            News::Thinks(_, t) => self.thinks.push_str(&t),
            News::Asks(id, a) => drop(self.asks.insert(id, a)),
            News::Returned { message, .. } => self.returned.push(message),
            News::Toast(t) => self.toasts.push(t),
        }
    }
}

impl Seen {
    pub fn open(home: &Path, engines: Option<Vec<Arc<dyn Engine>>>, idle: Option<Duration>) -> Seen {
        let news = Arc::new(Mutex::new(Known::default()));
        let to = news.clone();
        let bundled = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("plugins");
        let mut setup = Setup::new(home, bundled, Arc::new(move |n| to.lock().got(n)));
        setup.engines = engines;
        setup.idle = idle.unwrap_or(setup.idle);
        Seen { core: Core::open(setup).unwrap(), news }
    }
    pub fn create(&self, cwd: Option<PathBuf>, on: Choice, message: Message) -> String {
        let n = self.news.lock().created.len();
        self.core.tell(Command::Send { chat: None, cwd, on, message });
        until("a new chat", || self.news.lock().created.get(n).cloned())
    }
    pub fn send(&self, id: &str, text: &str) {
        let (chat, on) = (Some(id.to_string()), Choice::default());
        self.core.tell(Command::Send { chat, cwd: None, on, message: text.into() });
    }
    /// All of a chat, once everything asked for until now has been dealt with.
    pub fn items(&self, id: &str) -> Vec<Item> {
        let n = self.news.lock().opened;
        self.core.tell(Command::Open(id.into()));
        until("the chat", || (self.news.lock().opened > n).then_some(()));
        self.news.lock().items[id].clone()
    }
    pub fn asks(&self, id: &str) -> Vec<Ask> {
        self.items(id);
        self.news.lock().asks[id].clone()
    }
    pub fn working(&self, id: &str) -> bool {
        self.news.lock().chats.iter().any(|c| c.id == id && (c.working || !c.unsent.is_empty()))
    }
    #[track_caller]
    pub fn quiet(&self, id: &str) {
        self.items(id);
        until("the turn to end", || (!self.working(id)).then_some(()));
    }
    #[track_caller]
    pub fn asked(&self, id: &str) -> Ask {
        until("an ask", || self.news.lock().asks.get(id).and_then(|a| a.first().cloned()))
    }
    #[track_caller]
    pub fn toast(&self, part: &str) {
        until(part, || self.news.lock().toasts.iter().any(|t| t.contains(part)).then_some(()));
    }
    pub fn turn(&self, plugin: &str, on: bool) {
        self.core.tell(Command::Turn { plugin: plugin.into(), on });
        until("the switch", || self.news.lock().plugins.iter().any(|p| p.name == plugin && p.on == on).then_some(()));
    }
    #[track_caller]
    pub fn ready(&self, plugin: &str) {
        let well = |p: &PluginView| p.name == plugin && p.on && !p.starting && p.error.is_none();
        until(plugin, || self.news.lock().plugins.iter().any(well).then_some(()));
    }
    #[track_caller]
    pub fn error(&self, plugin: &str) -> String {
        let error = |p: &PluginView| if p.name == plugin { p.error.clone() } else { None };
        until("the plugin's error", || self.news.lock().plugins.iter().find_map(error))
    }
}
