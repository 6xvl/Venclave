//! The chats on disk: threads.json, and what was said in threads\<id>.jsonl.
use crate::{
    base::store,
    schema::{Chat, Item},
};
use std::{
    fs, io,
    io::Write,
    path::{Path, PathBuf},
};

pub struct Files {
    home: PathBuf,
}

impl Files {
    pub fn open(home: &Path) -> io::Result<(Files, Vec<Chat>)> {
        let files = Files { home: home.into() };
        fs::create_dir_all(home.join("threads"))?;
        let chats = store::read_json(&files.list())?;
        Ok((files, chats))
    }
    fn list(&self) -> PathBuf {
        self.home.join("threads.json")
    }
    fn items(&self, id: &str) -> PathBuf {
        self.home.join("threads").join(format!("{id}.jsonl"))
    }

    pub fn save(&self, chats: &[Chat]) -> io::Result<()> {
        store::write_json(&self.list(), &chats)
    }
    /// It starts on a new line, whatever happened to the one before.
    pub fn add(&self, id: &str, item: &Item) -> io::Result<()> {
        let line = format!("\n{}\n", serde_json::to_string(item)?);
        fs::OpenOptions::new().create(true).append(true).open(self.items(id))?.write_all(line.as_bytes())
    }
    /// A line that was only half written, by a full disk or a crash, is left out.
    pub fn read(&self, id: &str) -> Vec<Item> {
        let all = fs::read(self.items(id)).unwrap_or_default();
        all.split(|b| *b == b'\n').filter_map(|l| serde_json::from_slice(l).ok()).collect()
    }
    pub fn remove(&self, id: &str) {
        let _ = fs::remove_file(self.items(id));
    }
    /// A folder for a chat that has none.
    pub fn scratch(&self, id: &str) -> io::Result<PathBuf> {
        let dir = scratch(&self.home).join(id);
        fs::create_dir_all(&dir).map(|()| dir)
    }
}

pub fn scratch(home: &Path) -> PathBuf {
    home.join("scratch")
}
