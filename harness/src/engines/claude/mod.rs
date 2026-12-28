//! Claude Code as an engine: the program itself, run in the background with the user's own sign-in. It speaks JSON
//! lines both ways, see `speech`; what it asks of the plugins is in `requests`.
mod requests;
mod speech;

use super::{Engine, Event, Host, PLAN, Prompt, Run, lines::Lines};
use crate::{
    base::{process, store},
    schema::{Ask, Chat, EngineView, Mode, Model, Named},
};
use parking_lot::Mutex;
use serde_json::{Map, Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Arc,
};

const TOOLS: &str = "plugins";
const HOOK_SECONDS: u64 = 240;
/// Each stands for the newest of its kind. The names are only a start: Claude Code says which one it is.
const MODELS: [(&str, &str); 4] =
    [("opus", "Opus 5.6"), ("fable", "Fable 5.2"), ("sonnet", "Sonnet 5.6"), ("haiku", "Haiku 5.5")];

/// Claude with the user's subscription.
pub struct Claude {
    program: Option<String>,
    names: Arc<Names>,
}

/// What "opus" and the like stand for at the moment, as Claude Code said last.
struct Names {
    file: PathBuf,
    known: Mutex<BTreeMap<String, String>>,
}

impl Claude {
    pub fn new(home: &Path, program: Option<String>) -> Self {
        let file = home.join("models.json");
        let known = Mutex::new(store::read_json(&file).unwrap_or_default());
        Claude { program, names: Arc::new(Names { file, known }) }
    }
}

impl Engine for Claude {
    fn view(&self) -> EngineView {
        let known = self.names.known.lock();
        let name = |(id, name): (&str, &str)| Model {
            id: id.into(),
            name: known.get(id).cloned().unwrap_or(name.into()),
            older: false,
        };
        EngineView { id: "claude".into(), name: "Claude".into(), models: MODELS.map(name).into(), effort: true }
    }
    fn start(&self, chat: &Chat, host: Host) -> Result<Box<dyn Run>, String> {
        let (names, short, tell) = (self.names.clone(), chat.on.model.clone(), host.tell.clone());
        start(chat, host, self.program.as_deref(), None, move |full| {
            if names.learn(&short, full) {
                tell(Event::Changed);
            }
        })
    }
}

impl Names {
    /// "claude-opus-5-6" for "opus": it is shown as Opus 5.6.
    fn learn(&self, short: &str, full: &str) -> bool {
        let mut parts = full.trim_start_matches("claude-").split('-');
        if parts.next() != Some(short) || short.is_empty() {
            return false;
        }
        let version = parts.take_while(|p| p.len() < 3 && p.bytes().all(|b| b.is_ascii_digit())).collect::<Vec<_>>();
        let name = format!("{}{} {}", short[..1].to_uppercase(), &short[1..], version.join("."));
        let mut known = self.known.lock();
        let new = known.insert(short.into(), name.clone()) != Some(name);
        if new {
            let _ = store::write_json(&self.file, &*known);
        }
        new
    }
}

struct Process(Lines);

impl Run for Process {
    fn send(&self, prompt: &Prompt) {
        self.0.write(speech::message(prompt));
    }
    fn interrupt(&self) {
        self.0.write(json!({"type": "control_request", "request_id": "stop", "request": {"subtype": "interrupt"}}));
    }
    fn answer(&self, ask: &Ask, yes: bool) {
        self.0.write(speech::answer(ask, yes));
    }
    fn kill(&self) {
        self.0.kill();
    }
}

fn program(set: Option<&str>) -> Result<PathBuf, String> {
    let var = |v| PathBuf::from(std::env::var_os(v).unwrap_or_default());
    let known = [
        set.map(PathBuf::from),
        Some(var("APPDATA").join("npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe")),
        Some(var("USERPROFILE").join(".local/bin/claude.exe")),
    ];
    let found = known.into_iter().flatten().find(|p| p.is_file()).or_else(|| process::find("claude").ok());
    found
        .ok_or_else(|| "Claude Code is not installed. Install it, or set \"claude\" to its path in config.json.".into())
}

/// Another server that speaks Anthropic's language.
pub struct Elsewhere<'a> {
    pub url: &'a str,
    /// For a server that isn't on this PC.
    pub key: Option<&'a str>,
}

/// `at`: None for the user's own Claude. `learn` is told the model's full name.
pub fn start(
    chat: &Chat,
    host: Host,
    set: Option<&str>,
    at: Option<Elsewhere>,
    learn: impl Fn(&str) + Send + 'static,
) -> Result<Box<dyn Run>, String> {
    let mut c = process::command(program(set)?);
    c.current_dir(&chat.cwd);
    // Settings of a Claude session the harness may have been started from don't belong in a new one.
    for (k, _) in std::env::vars_os() {
        let k = k.to_string_lossy().to_uppercase();
        if (k.starts_with("CLAUDE") || k.starts_with("ANTHROPIC")) && k != "CLAUDE_CONFIG_DIR" {
            c.env_remove(k);
        }
    }
    let servers = json!({"mcpServers": {TOOLS: {"type": "sdk", "name": TOOLS}}}).to_string();
    c.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]);
    c.args(["--include-partial-messages", "--permission-prompt-tool", "stdio", "--disallowedTools", "AskUserQuestion"]);
    c.args(["--mcp-config", &servers, "--allowedTools", &format!("mcp__{TOOLS}")]);
    c.args(["--permission-mode", chat.on.mode.value(), "--model", &chat.on.model]);
    if let Some(s) = &chat.session {
        c.args(["--resume", s]);
    }
    // Claude Code keeps what the model thinks to itself unless it is asked for a summary.
    let mut settings = json!({"showThinkingSummaries": true});
    if at.as_ref().is_none_or(|a| a.key.is_some()) {
        c.args(["--effort", chat.on.effort.value()]);
    }
    // Hiding the key from commands also makes Claude Code forget the mode and ask about everything.
    let by = at.as_ref().and_then(|a| a.key).map(|_| (chat.on.mode, chat.cwd.clone()));
    if by.is_some() && chat.on.mode == Mode::Plan {
        c.args(["--append-system-prompt", PLAN]);
    }
    if let Some(at) = at {
        // "[1m]" tells Claude Code how much fits; for the small jobs that doesn't matter.
        let (m, small) = (chat.on.model.as_str(), chat.on.model.trim_end_matches("[1m]"));
        let mut env = vec![
            ("ANTHROPIC_BASE_URL", at.url),
            ("ANTHROPIC_API_KEY", ""),
            ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
            ("ANTHROPIC_DEFAULT_HAIKU_MODEL", small),
            ("ANTHROPIC_DEFAULT_SONNET_MODEL", m),
            ("ANTHROPIC_DEFAULT_OPUS_MODEL", m),
        ];
        match at.key {
            // Not in the settings: they are part of the command line, which every program can read. Without the
            // user's own settings, so that nothing in them takes its place.
            Some(key) => {
                c.env("ANTHROPIC_AUTH_TOKEN", key).args(["--setting-sources", ""]);
                // The commands the model runs don't get it, or it could end up in the chat.
                env.push(("CLAUDE_CODE_SUBPROCESS_ENV_SCRUB", "1"));
            }
            None => env.push(("ANTHROPIC_AUTH_TOKEN", "local")),
        }
        c.envs(env.iter().copied());
        settings["env"] = env.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<String, Value>>().into();
        // Without the user's own rules, skills and servers: a small model has no room for them, and they are nobody
        // else's business.
        c.args(["--safe-mode", "--strict-mcp-config"]);
    }
    c.args(["--settings", &settings.to_string()]);

    let tell = host.tell.clone();
    let listen = move |back| {
        let mut reader = speech::Reader::new(host, back, learn, by);
        move |m: &Value| reader.got(m)
    };
    let gone = move |why: String| {
        tell(if speech::lost(&why) { Event::Lost(why.clone()) } else { Event::Gone(why.clone()) });
        tell(Event::Gone(why));
    };
    let lines = Lines::start(c, "Claude Code", listen, gone)?;
    let hook = |name| json!([{"matcher": "", "hookCallbackIds": [name], "timeout": HOOK_SECONDS}]);
    let hooks = json!({"PreToolUse": hook("before"), "PostToolUse": hook("after")});
    let first = json!({"subtype": "initialize", "sdkMcpServers": [TOOLS], "hooks": hooks});
    lines.write(json!({"type": "control_request", "request_id": "start", "request": first}));
    Ok(Box::new(Process(lines)))
}
