//! What a chat can run on. An engine starts runs; a run tells its chat what happens through `Host`. To add one, write
//! `Engine` and `Run` for it and add it to `all`.
mod claude;
mod codex;
mod lines;
mod server;

use crate::{
    base::picture,
    plugins::Plugins,
    schema::{Ask, Chat, Config, EngineView, Item, Message},
};
use base64::Engine as _;
use serde_json::Value;
use std::{path::Path, sync::Arc};

pub trait Engine: Send + Sync {
    fn view(&self) -> EngineView;
    /// Whose conversations it goes on with. Only engines with the same can take over from each other.
    fn memory(&self) -> &'static str {
        "claude"
    }
    /// Finds out again which models there are. It may take a while.
    fn look(&self) {}
    fn start(&self, chat: &Chat, host: Host) -> Result<Box<dyn Run>, String>;
}

/// A running engine. Dropping it lets it save and end by itself.
pub trait Run: Send {
    fn send(&self, prompt: &Prompt);
    fn interrupt(&self);
    fn answer(&self, ask: &Ask, yes: bool);
    /// Ends it now, with everything it started.
    fn kill(&self);
}

pub enum Event {
    /// The conversation's id.
    Session(String),
    /// Its `view` is different from before.
    Changed,
    /// How full the model's memory is, 0 to 1.
    Context(f32),
    Delta(String),
    /// More of what it thinks right now. All of it comes again as an `Item::Thought`.
    Thinks(String),
    Item(Item),
    Ask(Ask),
    /// The answer to this ask is no longer needed.
    Withdrawn(String),
    /// The turn is over, with what went wrong.
    End(Option<String>),
    /// The engine no longer has the conversation. The turn did not happen.
    Lost(String),
    /// The engine itself ended. Always the last.
    Gone(String),
}

/// What a run needs of the harness.
#[derive(Clone)]
pub struct Host {
    pub plugins: Arc<Plugins>,
    pub tell: Arc<dyn Fn(Event) + Send + Sync>,
}

pub fn all(home: &Path, config: &Config) -> Vec<Arc<dyn Engine>> {
    let own: [Arc<dyn Engine>; 2] =
        [Arc::new(claude::Claude::new(home, config.claude.clone())), Arc::new(codex::Codex::new(config.codex.clone()))];
    let other = |s| Arc::new(server::Other::new(s, config)) as Arc<dyn Engine>;
    own.into_iter().chain(config.servers().into_iter().map(other)).collect()
}

const RESULT_MAX: usize = 20_000;

/// A step's result, not longer than anyone would read.
fn clip(all: String) -> String {
    let n = all.chars().count();
    if n <= RESULT_MAX {
        return all;
    }
    all.chars().take(RESULT_MAX).collect::<String>() + &format!("\n({} more characters)", n - RESULT_MAX)
}

/// A message as engines get it: with its pictures. Of other files the agent gets the path, and reads them itself.
#[derive(Clone, Default)]
pub struct Prompt {
    pub text: String,
    pub pictures: Vec<Picture>,
}

#[derive(Clone)]
pub struct Picture {
    pub kind: &'static str,
    pub base64: String,
}

impl Prompt {
    pub fn load(message: &Message) -> Result<Prompt, String> {
        let (mut text, mut pictures, mut paths) = (message.text.clone(), vec![], vec![]);
        for file in &message.files {
            if !picture::is_one(file) {
                paths.push(format!("- {}", file.display()));
                continue;
            }
            let bytes = std::fs::read(file).map_err(|e| format!("{}: {e}", file.display()))?;
            let Ok((kind, bytes)) = picture::ready(&bytes) else {
                // No picture whatever its name says: the model can look at the file itself.
                paths.push(format!("- {}", file.display()));
                continue;
            };
            pictures.push(Picture { kind, base64: base64::engine::general_purpose::STANDARD.encode(bytes) });
        }
        if !paths.is_empty() {
            text = format!("{text}\n\nAttached files:\n{}", paths.join("\n")).trim_start().into();
        }
        Ok(Prompt { text, pictures })
    }
}

const PLAN: &str = "Only plan: look at what you need and say what you would do. Change nothing.";

/// Whether a step only changes a file in the chat's folder, wherever links and ".." lead. Not one whose name begins with
/// a dot, or in such a folder: what is in `.git` or `.claude` can start programs later.
fn in_folder(name: &str, input: &Value, cwd: &Path) -> bool {
    let real = |p: &Path| {
        let p = std::path::absolute(cwd.join(p)).ok()?;
        // What is new has no real place yet, but a folder above it does.
        let there = p.ancestors().find(|a| a.symlink_metadata().is_ok())?;
        Some(there.canonicalize().ok()?.join(p.strip_prefix(there).ok()?))
    };
    let Some(home) = real(cwd) else { return false };
    let plain = |p: &Path| p.iter().all(|part| !part.to_string_lossy().starts_with('.'));
    let inside = |p: &Value| {
        let p = p.as_str().and_then(|p| real(Path::new(p)));
        p.is_some_and(|p| p.strip_prefix(&home).is_ok_and(plain))
    };
    match name {
        "Write" | "Edit" | "Delete" => {
            inside(&input["file_path"]) && (input["moved_to"].is_null() || inside(&input["moved_to"]))
        }
        "NotebookEdit" => inside(&input["notebook_path"]),
        _ => false,
    }
}
