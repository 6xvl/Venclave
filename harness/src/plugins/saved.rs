//! A plugin's two files in data\: what it keeps, and what the user chose for it. Only choices that differ are written.
use crate::{base::store, schema::Setting};
use indexmap::IndexMap;
use parking_lot::Mutex;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

type All = BTreeMap<String, Value>;

pub struct Saved {
    data: PathBuf,
    chosen: PathBuf,
    settings: IndexMap<String, Setting>,
    /// Reading, changing and writing is one thing.
    one: Mutex<()>,
}

impl Saved {
    pub fn new(dir: &Path, name: &str, settings: IndexMap<String, Setting>) -> Saved {
        let file = |end: &str| dir.join(format!("{name}{end}"));
        Saved { data: file(".json"), chosen: file(".settings.json"), settings, one: Mutex::new(()) }
    }

    pub fn get(&self, key: &str) -> Result<Value, String> {
        let _one = self.one.lock();
        Ok(load(&self.data)?.remove(key).unwrap_or(Value::Null))
    }
    pub fn set(&self, key: &str, v: Value) -> Result<(), String> {
        self.change(&self.data, key, (!v.is_null()).then_some(v))
    }

    fn known(&self, key: &str) -> Result<&Setting, String> {
        self.settings.get(key).ok_or(format!("there is no setting \"{key}\""))
    }
    /// A saved choice that no longer fits, after the plugin changed, gives the default.
    pub fn setting(&self, key: &str) -> Result<Value, String> {
        let s = self.known(key)?;
        let _one = self.one.lock();
        Ok(load(&self.chosen)?.remove(key).filter(|v| s.check(v).is_ok()).unwrap_or_else(|| s.default()))
    }
    pub fn choose(&self, key: &str, v: Value) -> Result<(), String> {
        let s = self.known(key)?;
        s.check(&v).map_err(|e| format!("{} {e}", s.label(key)))?;
        self.change(&self.chosen, key, (v != s.default()).then_some(v))
    }

    fn change(&self, file: &Path, key: &str, v: Option<Value>) -> Result<(), String> {
        let _one = self.one.lock();
        let mut all = load(file)?;
        match v {
            Some(v) => all.insert(key.into(), v),
            None => all.remove(key),
        };
        store::write_json(file, &all).map_err(|e| e.to_string())
    }
    pub fn all(&self) -> IndexMap<String, (Setting, Value)> {
        let now =
            |(k, s): (&String, &Setting)| (k.clone(), (s.clone(), self.setting(k).unwrap_or_else(|_| s.default())));
        self.settings.iter().map(now).collect()
    }
}

fn load(file: &Path) -> Result<All, String> {
    store::read_json(file).map_err(|e| format!("{}: {e}", file.display()))
}
