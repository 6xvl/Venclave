//! Every shape the harness knows, each described once: the files on disk, the settings of a plugin, what the window can
//! ask for and what it is told. Everything else is built from these, so this folder uses nothing outside itself.
#[macro_use]
mod names;
mod chat;
mod config;
mod inbox;
mod plugin;
mod talk;

pub use chat::*;
pub use config::*;
pub use inbox::*;
pub use names::Named;
pub use plugin::*;
pub use talk::*;
