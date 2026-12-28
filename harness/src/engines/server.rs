//! Other models, on this PC or elsewhere, used through Claude Code. The server never gets the user's sign-in.
use super::{
    Engine, Host, Run,
    claude::{self, Elsewhere},
};
use crate::schema::{Chat, Config, EngineView, Model, Server};
use parking_lot::Mutex;
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    time::Duration,
};

pub struct Other {
    server: Server,
    program: Option<String>,
    keys: Option<PathBuf>,
    models: Mutex<Vec<Model>>,
}

impl Other {
    pub fn new(server: Server, config: &Config) -> Self {
        let models = Mutex::new(server.models.clone());
        Other { server, program: config.claude.clone(), keys: config.keys.clone(), models }
    }
}

impl Engine for Other {
    fn view(&self) -> EngineView {
        let Server { id, name, key, .. } = self.server.clone();
        EngineView { id, name, models: self.models.lock().clone(), effort: key.is_some() }
    }
    fn look(&self) {
        if self.server.models.is_empty() {
            let found = models(&self.server.url).unwrap_or_default();
            *self.models.lock() = found.into_iter().map(|id| Model { name: id.clone(), id, older: false }).collect();
        }
    }
    fn start(&self, chat: &Chat, host: Host) -> Result<Box<dyn Run>, String> {
        let key = match &self.server.key {
            Some(name) => Some(key(name, self.keys.as_deref()).ok_or_else(|| {
                let file = self
                    .keys
                    .as_ref()
                    .map_or("the file that \"keys\" in config.json names".into(), |f| f.display().to_string());
                format!(
                    "{} needs an API key. Put {name}=your-key into {file}, or into the environment.",
                    self.server.name
                )
            })?),
            None => None,
        };
        let at = Elsewhere { url: &self.server.url, key: key.as_deref() };
        claude::start(chat, host, self.program.as_deref(), Some(at), |_| {})
    }
}

/// From the environment, or the one line with that name in the user's own file of keys. Read again every time, so a new
/// one works at once.
fn key(name: &str, file: Option<&Path>) -> Option<String> {
    let bare = |v: &str| v.trim().trim_matches(['"', '\'']).to_string();
    let line = |l: &str| {
        let (n, v) = l.trim().trim_start_matches("export ").split_once('=')?;
        (n.trim() == name).then(|| bare(v))
    };
    let kept = || std::fs::read_to_string(file?).ok()?.trim_start_matches('\u{feff}').lines().find_map(line);
    std::env::var(name).ok().map(|v| bare(&v)).filter(|k| !k.is_empty()).or_else(kept).filter(|k| !k.is_empty())
}

/// What the server has right now; None when it isn't running.
fn models(url: &str) -> Option<Vec<String>> {
    let host = url.strip_prefix("http://")?.trim_end_matches('/');
    let mut s = TcpStream::connect_timeout(&host.to_socket_addrs().ok()?.next()?, Duration::from_millis(700)).ok()?;
    s.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    write!(s, "GET /v1/models HTTP/1.0\r\nHost: {host}\r\nConnection: close\r\n\r\n").ok()?;
    // Until the answer is whole. Some servers keep the line open after it.
    let (mut all, mut part) = (Vec::new(), [0; 8192]);
    while all.len() < 1 << 20 {
        let n = s.read(&mut part).ok().filter(|n| *n > 0)?;
        all.extend_from_slice(&part[..n]);
        if let Some(v) = body(&String::from_utf8_lossy(&all)) {
            return Some(v["data"].as_array()?.iter().filter_map(|m| m["id"].as_str().map(String::from)).collect());
        }
    }
    None
}

fn body(answer: &str) -> Option<Value> {
    let (_, b) = answer.split_once("\r\n\r\n")?;
    serde_json::from_str(b.get(b.find('{')?..=b.rfind('}')?)?).ok()
}
