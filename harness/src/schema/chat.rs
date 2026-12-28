use super::Inbox;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;

names! {
    /// What the agent may do without asking.
    #[derive(Default)]
    Mode {
        #[default] Ask = "default", "Ask before changes";
        Edit = "acceptEdits", "Edit files freely";
        Plan = "plan", "Only plan";
        Bypass = "bypassPermissions", "Bypass permissions";
    }
}

names! {
    #[derive(Default)]
    Effort {
        Low = "low", "Low";
        #[default] Medium = "medium", "Medium";
        High = "high", "High";
        ExtraHigh = "xhigh", "Extra high";
        Max = "max", "Max";
    }
}

/// What a chat runs on.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Choice {
    pub engine: String,
    pub model: String,
    #[serde(default)]
    pub mode: Mode,
    #[serde(default)]
    pub effort: Effort,
}

impl Default for Choice {
    fn default() -> Self {
        Choice { engine: "claude".into(), model: "opus".into(), mode: Mode::default(), effort: Effort::default() }
    }
}

/// An entry of threads.json.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Chat {
    pub id: String,
    pub title: String,
    pub cwd: PathBuf,
    #[serde(flatten)]
    pub on: Choice,
    /// The engine's own name for the conversation.
    pub session: Option<String>,
    pub updated: u64,
    /// How full the model's memory was after the last answer, 0 to 1.
    #[serde(default)]
    pub context: f32,
    #[serde(default)]
    pub working: bool,
    /// It works, but the engine doesn't have the message yet: the first of `unsent`.
    #[serde(default)]
    pub preparing: bool,
    /// Messages that did not reach the engine yet, in order. Kept, so that none is lost if the harness ends.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unsent: Vec<Message>,
    /// Its place in the list.
    #[serde(default)]
    pub inbox: Inbox,
}

/// A line of threads\<id>.jsonl.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Item {
    User {
        text: String,
        /// What a plugin made of it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sent: Option<String>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        files: Vec<PathBuf>,
    },
    Text {
        text: String,
    },
    /// What the model thought before it went on, in short.
    Thought {
        text: String,
    },
    Step {
        id: String,
        name: String,
        input: Value,
    },
    Result {
        id: String,
        text: String,
        error: bool,
    },
    Note {
        text: String,
        error: bool,
    },
}

/// What the user sends.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Message {
    pub text: String,
    #[serde(default)]
    pub files: Vec<PathBuf>,
}

impl Message {
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty() && self.files.is_empty()
    }
}

impl From<&str> for Message {
    fn from(text: &str) -> Self {
        Message { text: text.into(), files: vec![] }
    }
}

/// A step that waits for the user's yes or no.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Ask {
    pub id: String,
    pub name: String,
    pub input: Value,
}
