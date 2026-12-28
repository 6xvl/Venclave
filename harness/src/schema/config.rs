use super::Model;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// config.json, all of it optional.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Config {
    /// Where claude.exe is, if it isn't found by itself.
    pub claude: Option<String>,
    /// The same for codex.exe.
    pub codex: Option<String>,
    /// A file with a line NAME=key for each of the user's API keys.
    pub keys: Option<PathBuf>,
    /// Instead of the usual ones on this PC.
    pub local: Option<Vec<Server>>,
    /// Instead of DeepSeek.
    pub remote: Option<Vec<Server>>,
}

/// A model server that speaks Anthropic's /v1/messages. On this PC that is Ollama, llama.cpp, LM Studio and so on.
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
pub struct Server {
    pub id: String,
    pub name: String,
    pub url: String,
    /// The name of its API key, if it wants one.
    pub key: Option<String>,
    /// Without any, it is asked what it has.
    pub models: Vec<Model>,
}

impl Config {
    pub fn servers(&self) -> Vec<Server> {
        let local = || {
            [("ollama", "Ollama", "http://127.0.0.1:11434"), ("local", "Local server", "http://127.0.0.1:8088")]
                .map(|(id, name, url)| Server {
                    id: id.into(),
                    name: name.into(),
                    url: url.into(),
                    ..Default::default()
                })
                .into()
        };
        let remote = || {
            let models = [("deepseek-flash[1m]", "DeepSeek V4.1 Flash"), ("deepseek-v4-pro[1m]", "DeepSeek V4 Pro")];
            vec![Server {
                id: "deepseek".into(),
                name: "DeepSeek".into(),
                url: "https://api.deepseek.com/anthropic".into(),
                key: Some("DEEPSEEK_API_KEY".into()),
                models: models.map(|(id, name)| Model { id: id.into(), name: name.into(), older: false }).into(),
            }]
        };
        let remote = self.remote.clone().unwrap_or_else(remote);
        remote.into_iter().chain(self.local.clone().unwrap_or_else(local)).collect()
    }
}
