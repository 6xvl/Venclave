//! The plugins: a folder each, turned on and off by the user, started again when their files change or they break.
//!   message  { text, cwd }                 may answer with the text to send instead
//!   before   { name, input, cwd }          may answer with a reason not to do the step, or { input } to change it
//!   after    { name, input, result, cwd }  may answer with something the agent should know
//!   tool     { name, input }               for a tool the plugin offered
//! A plugin that may watch steps ("before") and isn't well stops every step: it may be there to prevent exactly this one.
//! What changes the plugins happens on one thread, `host`; the questions come from anywhere.
mod calls;
mod host;
mod plugin;
mod run;
mod saved;

use crate::{
    base::store,
    chats::Out,
    schema::{Tool, Use},
};
use host::{Do, Host};
use parking_lot::Mutex;
use plugin::Plugin;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc,
        mpsc::{Sender, channel},
    },
    thread,
    time::Duration,
};

const ASK: Duration = Duration::from_secs(10);
const TOOL: Duration = Duration::from_secs(60);

pub struct Step {
    pub name: String,
    pub input: Value,
    pub cwd: String,
}

/// The plugins as they are now, by name. Only the host changes it.
#[derive(Default)]
struct Shared {
    all: Mutex<BTreeMap<String, Arc<Plugin>>>,
}

impl Shared {
    fn list(&self) -> Vec<Arc<Plugin>> {
        self.all.lock().values().cloned().collect()
    }
    fn find(&self, name: &str) -> Option<Arc<Plugin>> {
        self.all.lock().get(name).cloned()
    }
}

pub struct Plugins {
    shared: Arc<Shared>,
    host: Sender<Do>,
}

impl Plugins {
    /// Starts what is on, and from then on follows the files. `tools_changed`: the agent has to be told.
    pub fn open(
        home: &Path,
        bundled: PathBuf,
        out: Out,
        tools_changed: impl Fn() + Send + 'static,
    ) -> Result<Arc<Plugins>, String> {
        run::unpack(home).map_err(|e| e.to_string())?;
        let (host, todo) = channel();
        let shared = Arc::new(Shared::default());
        let mut h = Host::new(home, bundled, out, shared.clone(), host.clone(), Box::new(tools_changed))?;
        h.settle(None);
        thread::Builder::new().name("plugins".into()).spawn(move || h.work(todo)).map_err(|e| e.to_string())?;
        Ok(Arc::new(Plugins { shared, host }))
    }
    fn tell(&self, d: Do) {
        let _ = self.host.send(d);
    }
    pub fn turn(&self, name: String, on: bool) {
        self.tell(Do::Turn(name, on));
    }
    pub fn set(&self, name: String, key: String, value: Value) {
        self.tell(Do::Set(name, key, value));
    }

    /// Asks a plugin, and waits for it if it is still starting. None: it is off or gone. If it was replaced meanwhile,
    /// the new one is asked.
    fn ask(&self, name: &str, event: Use, data: &Value, within: Duration) -> Option<Result<Value, String>> {
        loop {
            let p = self.shared.find(name).filter(|p| p.on)?;
            let said = p.ready().and_then(|r| r.ask(crate::schema::Named::value(event), data.clone(), within));
            let same = self.shared.find(name).is_some_and(|now| Arc::ptr_eq(&now, &p));
            if said.is_ok() || same {
                return Some(said);
            }
        }
    }
    fn asked(&self, what: Use) -> impl Iterator<Item = String> {
        self.shared.list().into_iter().filter(move |p| p.on && p.about.uses(what)).map(|p| p.name.clone())
    }

    pub fn message(&self, text: &str, cwd: &str) -> String {
        let mut text = text.to_string();
        for name in self.asked(Use::Message) {
            match self.ask(&name, Use::Message, &json!({"text": text, "cwd": cwd}), ASK) {
                Some(Ok(Value::String(t))) if !t.trim().is_empty() => text = t,
                Some(Err(e)) => store::log(&format!("{name}: message: {e}")),
                _ => {}
            }
        }
        text
    }
    /// Err: the step must not happen, and why. Ok(Some): it happens with this input.
    pub fn before(&self, step: Step) -> Result<Option<Value>, String> {
        let (mut input, mut changed) = (step.input, false);
        for name in self.asked(Use::Before) {
            let data = json!({"name": step.name, "input": input, "cwd": step.cwd});
            match self.ask(&name, Use::Before, &data, ASK).unwrap_or(Ok(Value::Null)) {
                Err(e) => {
                    let why = "watches steps and isn't working, so this step was stopped";
                    return Err(format!("The plugin {name} {why}: {e}. The user can mend it or turn it off."));
                }
                Ok(Value::String(why)) if !why.is_empty() => return Err(format!("{name}: {why}")),
                Ok(Value::Object(mut o)) => {
                    if let Some(new @ Value::Object(_)) = o.remove("input") {
                        (input, changed) = (new, true);
                    }
                }
                Ok(_) => {}
            }
        }
        Ok(changed.then_some(input))
    }
    pub fn after(&self, step: Step, result: String) -> Option<String> {
        let data = json!({"name": step.name, "input": step.input, "result": result, "cwd": step.cwd});
        let mut add = vec![];
        for name in self.asked(Use::After) {
            match self.ask(&name, Use::After, &data, ASK) {
                Some(Ok(Value::String(t))) if !t.is_empty() => add.push(format!("{name}: {t}")),
                Some(Err(e)) => store::log(&format!("{name}: after: {e}")),
                _ => {}
            }
        }
        (!add.is_empty()).then(|| add.join("\n"))
    }

    pub fn tools(&self) -> Vec<Tool> {
        self.shared.list().iter().flat_map(|p| p.tools()).collect()
    }
    pub fn call_tool(&self, tool: &str, input: Value) -> Result<String, String> {
        let gone = || format!("there is no tool {tool}");
        let p = self.shared.list().into_iter().find(|p| p.tools().iter().any(|t| t.name == tool)).ok_or_else(gone)?;
        let said = self.ask(&p.name, Use::Tool, &json!({"name": tool, "input": input}), TOOL).ok_or_else(gone)??;
        Ok(match said {
            Value::Null => "done".into(),
            Value::String(s) => s,
            v => v.to_string(),
        })
    }

    pub fn close(&self) {
        let (done, wait) = channel();
        self.tell(Do::Close(done));
        let _ = wait.recv_timeout(Duration::from_secs(4));
    }
}
