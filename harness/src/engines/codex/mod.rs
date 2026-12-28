//! Codex as an engine: the program itself (`codex app-server`), with the user's own ChatGPT sign-in. What it says is in
//! `speech`, what it asks before a step in `requests`.
mod requests;
mod speech;

use super::{Engine, Event, Host, PLAN, Prompt, Run, lines::Lines};
use crate::{
    base::process,
    schema::{Ask, Chat, Effort, EngineView, Mode, Model, Named},
};
use parking_lot::Mutex;
use serde_json::{Value, json};
use speech::{Reader, State};
use std::{
    path::PathBuf,
    process::Command,
    sync::{Arc, mpsc::channel},
    time::Duration,
};

pub struct Codex {
    program: Option<String>,
    /// With how hard each can think, from the least on.
    models: Mutex<Vec<(Model, Vec<String>)>>,
}

impl Codex {
    pub fn new(program: Option<String>) -> Self {
        Codex { program, models: Mutex::default() }
    }
}

impl Engine for Codex {
    fn view(&self) -> EngineView {
        let models = self.models.lock().iter().map(|m| m.0.clone()).collect();
        EngineView { id: "codex".into(), name: "Codex".into(), models, effort: true }
    }
    fn memory(&self) -> &'static str {
        "codex"
    }
    fn look(&self) {
        if self.models.lock().is_empty()
            && let Some(found) = program(self.program.as_deref()).ok().and_then(models)
        {
            *self.models.lock() = found;
        }
    }
    fn start(&self, chat: &Chat, host: Host) -> Result<Box<dyn Run>, String> {
        let known = self.models.lock().iter().find(|m| m.0.id == chat.on.model).map(|m| m.1.clone());
        let effort = effort(chat.on.effort, &known.unwrap_or_default());
        let state = Arc::new(Mutex::new(State::default()));
        let (mode, cwd, tell) = (chat.on.mode, chat.cwd.to_string_lossy().into_owned(), host.tell.clone());
        let tools: Vec<Value> = host.plugins.tools().iter().map(tool).collect();
        let shared = state.clone();
        let listen = move |back| {
            let mut reader = Reader::new(host, back, shared, mode, cwd, effort);
            move |m: &Value| reader.got(m)
        };
        let gone = move |why| tell(Event::Gone(why));
        let lines = Lines::start(command(program(self.program.as_deref())?, chat), "Codex", listen, gone)?;
        hello(|v| lines.write(v));
        lines.write(open(chat, tools));
        Ok(Box::new(Running { lines, state }))
    }
}

struct Running {
    lines: Lines,
    state: Arc<Mutex<State>>,
}

impl Run for Running {
    fn send(&self, prompt: &Prompt) {
        if let Some(v) = self.state.lock().begin(prompt.clone()) {
            self.lines.write(v);
        }
    }
    fn interrupt(&self) {
        if let Some(v) = self.state.lock().interrupt() {
            self.lines.write(v);
        }
    }
    fn answer(&self, ask: &Ask, yes: bool) {
        if let Some(v) = self.state.lock().answer(&ask.id, yes) {
            self.lines.write(v);
        }
    }
    fn kill(&self) {
        self.lines.kill();
    }
}

fn program(set: Option<&str>) -> Result<PathBuf, String> {
    let var = |v| PathBuf::from(std::env::var_os(v).unwrap_or_default());
    let own = var("USERPROFILE").join(".codex/packages/standalone/current/bin/codex.exe");
    // The ChatGPT app brings one along, in a folder with another name after every update.
    let apps = std::fs::read_dir(var("LOCALAPPDATA").join("OpenAI/Codex/bin")).into_iter().flatten().flatten();
    let newest =
        apps.map(|d| d.path().join("codex.exe")).filter_map(|p| Some((p.metadata().ok()?.modified().ok()?, p)));
    let newest = newest.max().map(|n| n.1);
    let known = [set.map(PathBuf::from), Some(own), newest].into_iter().flatten().find(|p| p.is_file());
    known.or_else(|| process::find("codex").ok()).ok_or_else(|| {
        "Codex is not installed. Install it and run \"codex login\", or set \"codex\" to its path in config.json."
            .into()
    })
}

fn bare(program: PathBuf) -> Command {
    let mut c = process::command(program);
    // What a Codex session left behind that the harness may have been started from.
    for (k, _) in std::env::vars_os() {
        let k = k.to_string_lossy().to_uppercase();
        if k.starts_with("CODEX_") && k != "CODEX_HOME" {
            c.env_remove(k);
        }
    }
    c.env("RUST_LOG", "off").arg("app-server");
    c
}
fn command(program: PathBuf, chat: &Chat) -> Command {
    let mut c = bare(program);
    c.current_dir(&chat.cwd);
    c
}

fn hello(write: impl Fn(Value)) {
    let me = json!({"name": "venclave", "title": "Venclave", "version": env!("CARGO_PKG_VERSION")});
    let can = json!({"experimentalApi": true, "requestAttestation": false});
    write(json!({"id": "hello", "method": "initialize", "params": {"clientInfo": me, "capabilities": can}}));
    write(json!({"method": "initialized"}));
}

/// The conversation, a new one or the chat's own. Codex asks before every command that isn't known to only read, and
/// before every change of a file: `requests` lets the plugins see it and then decides by the chat's mode.
fn open(chat: &Chat, tools: Vec<Value>) -> Value {
    let sandbox = match chat.on.mode {
        Mode::Plan => "read-only",
        Mode::Ask | Mode::Edit => "workspace-write",
        Mode::Bypass => "danger-full-access",
    };
    let mut p = json!({
        "cwd": chat.cwd, "model": chat.on.model, "approvalPolicy": "untrusted", "approvalsReviewer": "user",
        "sandbox": sandbox,
    });
    if chat.on.mode == Mode::Plan {
        p["developerInstructions"] = json!(PLAN);
    }
    let method = match &chat.session {
        Some(s) => {
            (p["threadId"], p["excludeTurns"]) = (json!(s), json!(true));
            "thread/resume"
        }
        None => {
            p["dynamicTools"] = json!(tools);
            "thread/start"
        }
    };
    json!({"id": "open", "method": method, "params": p})
}

fn tool(t: &crate::schema::Tool) -> Value {
    let mut t = json!(t);
    t["type"] = json!("function");
    t
}

/// The wanted one, or the most the model can do.
fn effort(wanted: Effort, can: &[String]) -> Option<String> {
    let wanted = wanted.value();
    if can.is_empty() || can.iter().any(|c| c == wanted) {
        return Some(wanted.into());
    }
    Effort::ALL.iter().rev().map(|e| e.value()).find(|e| can.iter().any(|c| c == e)).map(String::from)
}

fn models(program: PathBuf) -> Option<Vec<(Model, Vec<String>)>> {
    let (found, wait) = channel();
    let listen = move |_| {
        move |m: &Value| {
            if m["id"] == "models" {
                let _ = found.send(m["result"]["data"].clone());
            }
        }
    };
    let lines = Lines::start(bare(program), "Codex", listen, |_| {}).ok()?;
    hello(|v| lines.write(v));
    lines.write(json!({"id": "models", "method": "model/list", "params": {}}));
    let all = wait.recv_timeout(Duration::from_secs(20)).ok()?;
    lines.kill();
    let text = |v: &Value| v.as_str().unwrap_or("").to_string();
    let efforts = |m: &Value| -> Vec<String> {
        m["supportedReasoningEfforts"].as_array().into_iter().flatten().map(|e| text(&e["reasoningEffort"])).collect()
    };
    let one = |m: &Value| (Model { id: text(&m["model"]), name: text(&m["displayName"]), older: false }, efforts(m));
    // Someone can teach Codex to use Claude; that one is already here by itself.
    let own = |m: &&Value| m["hidden"] != true && !text(&m["displayName"]).starts_with("Claude");
    let mut all: Vec<_> = all.as_array()?.iter().filter(own).map(one).collect();
    mark_older(all.iter_mut().map(|m| &mut m.0).collect());
    Some(all)
}

/// Codex lists all it can still run. "GPT-6.2-Sol" is the newest Sol; what is a whole number behind is old in any case.
fn mark_older(mut all: Vec<&mut Model>) {
    let kind = |m: &Model| -> (String, Vec<u32>) {
        let mut words = m.name.split(['-', ' ']);
        let version = words.clone().find(|w| w.starts_with(|c: char| c.is_ascii_digit())).unwrap_or("");
        let numbers = version.split('.').filter_map(|n| n.parse().ok()).collect();
        (words.by_ref().filter(|w| *w != version).collect::<Vec<_>>().join(" ").to_lowercase(), numbers)
    };
    let kinds: Vec<_> = all.iter().map(|m| kind(m)).collect();
    let newest = kinds.iter().filter_map(|k| k.1.first()).max().copied();
    for (m, (name, version)) in all.iter_mut().zip(&kinds) {
        m.older = version.first().is_some_and(|v| Some(*v) < newest)
            || (!version.is_empty() && kinds.iter().any(|(n, v)| n == name && v > version));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_newest_of_each_kind() {
        let names = [
            "GPT-6.3-Astra",
            "GPT-6.1-Sol",
            "GPT-6.2-Sol",
            "GPT-6-Astra",
            "GPT-6.1 Terra",
            "GPT-6-Luna",
            "GPT-5.6-Sol",
            "GPT-5.6-Terra",
            "GPT-5.5",
            "GPT-5",
            "o3",
            "Codex Mini",
            "GPT-Luna",
        ];
        let mut all: Vec<_> = names.map(|n| Model { id: n.into(), name: n.into(), older: false }).into();
        mark_older(all.iter_mut().collect());
        let newest: Vec<_> = all.iter().filter(|m| !m.older).map(|m| m.name.as_str()).collect();
        assert_eq!(
            newest,
            ["GPT-6.3-Astra", "GPT-6.2-Sol", "GPT-6.1 Terra", "GPT-6-Luna", "o3", "Codex Mini", "GPT-Luna"]
        );
    }
}
