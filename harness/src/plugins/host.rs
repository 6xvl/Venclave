//! The one thread that starts, replaces and ends plugins, and tells the window about them.
use super::{Shared, plugin::Plugin};
use crate::{
    base::store,
    chats::Out,
    schema::{About, Language, Named, News, Theme, Tool},
};
use notify::Watcher;
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    panic::{AssertUnwindSafe, catch_unwind},
    path::{Path, PathBuf},
    sync::{
        Arc,
        mpsc::{Receiver, Sender, channel},
    },
    thread,
    time::{Duration, Instant, UNIX_EPOCH},
};

/// A plugin that breaks this often within a minute is left alone until it changes.
const BREAKS: usize = 3;
const MINUTE: Duration = Duration::from_secs(60);
const PAUSE: Duration = Duration::from_millis(300);

pub enum Do {
    /// Something in the folders changed.
    Files,
    Turn(String, bool),
    Set(String, String, Value),
    /// A running plugin ended or hung.
    Broke(Arc<Plugin>, String),
    /// Something that is shown of a plugin changed.
    Show,
    Close(Sender<()>),
}

pub struct Host {
    home: PathBuf,
    dirs: [PathBuf; 2],
    /// What the user turned on or off.
    chosen: BTreeMap<String, bool>,
    broke: HashMap<String, Vec<Instant>>,
    out: Out,
    shared: Arc<Shared>,
    me: Sender<Do>,
    tools: Vec<Tool>,
    tools_changed: Box<dyn Fn() + Send>,
    _watcher: notify::RecommendedWatcher,
}

impl Host {
    pub fn new(
        home: &Path,
        bundled: PathBuf,
        out: Out,
        shared: Arc<Shared>,
        me: Sender<Do>,
        tools_changed: Box<dyn Fn() + Send>,
    ) -> Result<Host, String> {
        let chosen = store::read_json(&home.join("plugins.json")).map_err(|e| e.to_string())?;
        let dirs = [bundled, home.join("plugins")];
        fs::create_dir_all(&dirs[1]).map_err(|e| e.to_string())?;
        let watcher = watch(&dirs, me.clone()).map_err(|e| e.to_string())?;
        let (broke, tools) = (HashMap::new(), vec![]);
        Ok(Host { home: home.into(), dirs, chosen, broke, out, shared, me, tools, tools_changed, _watcher: watcher })
    }

    pub fn work(mut self, todo: Receiver<Do>) {
        while let Ok(d) = todo.recv() {
            if let Do::Close(done) = d {
                let ending: Vec<_> = self.shared.list().iter().map(|p| p.stop()).collect();
                ending.into_iter().for_each(|t| drop(t.join()));
                let _ = done.send(());
                return;
            }
            let _ = catch_unwind(AssertUnwindSafe(|| self.handle(d)));
        }
    }

    fn handle(&mut self, d: Do) {
        match d {
            Do::Files => self.settle(None),
            Do::Turn(name, on) => {
                self.broke.remove(&name);
                let before = self.chosen.insert(name.clone(), on);
                if let Err(e) = store::write_json(&self.home.join("plugins.json"), &self.chosen) {
                    match before {
                        Some(b) => self.chosen.insert(name.clone(), b),
                        None => self.chosen.remove(&name),
                    };
                    self.toast(format!("plugins.json could not be written: {e}"));
                }
                self.settle(Some(&name));
            }
            Do::Set(name, key, value) => {
                let Some(p) = self.shared.find(&name) else { return };
                match p.saved.choose(&key, value) {
                    Ok(()) => self.settle(Some(&name)),
                    Err(e) => {
                        self.toast(format!("{name}: {e}"));
                        self.show();
                    }
                }
            }
            Do::Broke(p, why) => self.mend(p, why),
            Do::Show => self.show(),
            Do::Close(_) => {}
        }
    }

    fn toast(&self, text: String) {
        (self.out)(News::Toast(text));
    }

    fn mend(&mut self, p: Arc<Plugin>, why: String) {
        if !self.shared.find(&p.name).is_some_and(|now| Arc::ptr_eq(&now, &p)) {
            return; // it was replaced already
        }
        let times = self.broke.entry(p.name.clone()).or_default();
        times.retain(|t| t.elapsed() < MINUTE);
        times.push(Instant::now());
        if times.len() > BREAKS {
            self.toast(format!("{} keeps breaking, so it stays off until it changes: {why}", p.name));
            p.give_up(why);
            self.show();
        } else {
            store::log(&format!("{}: is started again", p.name));
            self.settle(Some(&p.name));
        }
    }

    fn catalog(&self) -> BTreeMap<String, (PathBuf, Language)> {
        let mut out = BTreeMap::new();
        for dir in self.dirs.iter().flat_map(|d| fs::read_dir(d).into_iter().flatten().flatten()) {
            let index = |l: &Language| (dir.path().join(format!("index.{}", l.value())), *l);
            if let Some(found) = Language::ALL.iter().map(index).find(|(f, _)| f.is_file()) {
                out.entry(dir.file_name().to_string_lossy().into_owned()).or_insert(found);
            }
        }
        out
    }

    /// Brings every plugin to what its folder and the user's choices say. `again` is replaced even if nothing changed.
    pub fn settle(&mut self, again: Option<&str>) {
        let found = self.catalog();
        for p in self.shared.list().iter().filter(|p| !found.contains_key(&p.name)) {
            self.shared.all.lock().remove(&p.name);
            p.stop();
        }
        for (name, (file, language)) in found {
            let Some(dir) = file.parent() else { continue };
            let seen = signature(dir);
            let old = self.shared.find(&name);
            if again != Some(name.as_str()) && old.as_ref().is_some_and(|p| p.file == file && p.seen == seen) {
                continue;
            }
            if old.as_ref().is_some_and(|p| p.seen != seen) {
                self.broke.remove(&name);
            }
            let (mut about, bad) = match fs::read_to_string(dir.join("plugin.json")).map(|t| About::parse(&t)) {
                Ok(Err(e)) => (About::default(), Some(format!("plugin.json: {e}"))),
                Ok(Ok(a)) => (a, None),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (About::default(), None),
                Err(e) => (About::default(), Some(format!("plugin.json: {e}"))),
            };
            // Broken, it can't be known whether it is on by itself or watches steps. So it counts as on, and stops them.
            about.default_enabled |= bad.is_some();
            let on = self.chosen.get(&name).copied().unwrap_or(about.default_enabled);
            let p = Plugin::new(&self.home, name.clone(), file, language, seen, about, on, bad);
            // From here on a step waits for the new one. That starts when the old one has said goodbye: both have the
            // same files.
            self.shared.all.lock().insert(name, p.clone());
            let goodbye = old.map(|o| o.stop());
            p.start(goodbye, &self.home, self.shared.clone(), self.me.clone(), self.out.clone());
        }
        self.show();
    }

    fn show(&mut self) {
        let all = self.shared.list();
        let theme: Theme = all.iter().flat_map(|p| p.theme()).collect();
        (self.out)(News::Plugins(all.iter().map(|p| p.view()).collect(), theme));
        let tools: Vec<Tool> = all.iter().flat_map(|p| p.tools()).collect();
        if tools != self.tools {
            self.tools = tools;
            (self.tools_changed)();
        }
    }
}

/// Tells the host once the saving is over.
fn watch(dirs: &[PathBuf], host: Sender<Do>) -> notify::Result<notify::RecommendedWatcher> {
    let (tell, told) = channel();
    let mut watcher = notify::recommended_watcher(move |_| {
        let _ = tell.send(());
    })?;
    for d in dirs.iter().filter(|d| d.is_dir()) {
        watcher.watch(d, notify::RecursiveMode::Recursive)?;
    }
    thread::spawn(move || {
        while told.recv().is_ok() {
            while told.recv_timeout(PAUSE).is_ok() {}
            if host.send(Do::Files).is_err() {
                return;
            }
        }
    });
    Ok(watcher)
}

/// Different when any file in the folder is.
fn signature(dir: &Path) -> String {
    let (mut out, mut todo) = (vec![], vec![dir.to_path_buf()]);
    while let Some(d) = todo.pop() {
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            let Ok(m) = e.metadata() else { continue };
            if m.is_dir() {
                todo.push(e.path());
                continue;
            }
            let at = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).unwrap_or_default();
            out.push(format!("{}:{}:{}", e.path().display(), at.as_nanos(), m.len()));
        }
    }
    out.sort();
    out.join("|")
}
