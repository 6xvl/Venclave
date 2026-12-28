//! All that goes between the harness and whatever shows it. The window never reads or changes anything another way.
use super::{Ask, Chat, Choice, Item, Message, PluginView, Put, Theme};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum Command {
    /// Answered with `News::Opened`; from then on the chat's items follow one by one.
    Open(String),
    /// Without a chat, a new one begins: in `cwd`, or in an empty folder of its own.
    Send {
        chat: Option<String>,
        cwd: Option<PathBuf>,
        on: Choice,
        message: Message,
    },
    Change(String, Choice),
    Answer {
        chat: String,
        ask: String,
        yes: bool,
    },
    Stop(String),
    Remove(String),
    /// Moves a chat in the list.
    Put(String, Put),
    /// Looks again which models there are.
    Look,
    Turn {
        plugin: String,
        on: bool,
    },
    Set {
        plugin: String,
        key: String,
        value: Value,
    },
}

/// Arrives in the order it happened.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum News {
    Chats(Vec<Chat>),
    Engines(Vec<EngineView>),
    Plugins(Vec<PluginView>, Theme),
    Created(String),
    /// Everything of a chat up to now.
    Opened {
        chat: String,
        items: Vec<Item>,
        typing: String,
        asks: Vec<Ask>,
    },
    Item(String, Item),
    /// More of the text that is being written. It ends with an `Item::Text`.
    Delta(String, String),
    /// More of what it thinks right now, for the moment only.
    Thinks(String, String),
    Asks(String, Vec<Ask>),
    /// A message that didn't go out, so that the user has it back.
    Returned {
        chat: Option<String>,
        message: Message,
    },
    Toast(String),
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct EngineView {
    pub id: String,
    pub name: String,
    pub models: Vec<Model>,
    /// Whether it can be told how hard to think.
    pub effort: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Model {
    pub id: String,
    pub name: String,
    /// There is a newer one of its kind.
    #[serde(default)]
    pub older: bool,
}
