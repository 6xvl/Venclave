//! Everything a plugin can ask for, whatever its language.
use super::{ASK, Shared, host::Do, plugin::Plugin, run::Calls};
use crate::{
    base::store,
    chats::Out,
    schema::{Named, News, Tool, Use},
};
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::{
    sync::{Arc, Weak, mpsc::Sender},
    thread,
    time::Duration,
};

/// What a plugin may still do while it says goodbye.
const KEEPING: [&str; 4] = ["log", "get", "set", "setting"];

pub struct Caller {
    pub plugin: Weak<Plugin>,
    pub shared: Arc<Shared>,
    pub host: Sender<Do>,
    pub out: Out,
}

/// What a plugin gave, by place.
struct Args<'a>(&'a str, Vec<Value>);

impl Args<'_> {
    fn value(&self, i: usize) -> Value {
        self.1.get(i).cloned().unwrap_or(Value::Null)
    }
    fn get<T: DeserializeOwned>(&self, i: usize, what: &str) -> Result<T, String> {
        serde_json::from_value(self.value(i)).map_err(|e| format!("{}: {what}: {e}", self.0))
    }
}

impl Calls for Caller {
    fn call(&self, name: &str, args: Vec<Value>) -> Result<Value, String> {
        let p = self.plugin.upgrade().ok_or("the plugin is off")?;
        if !p.alive() && !(p.leaving() && KEEPING.contains(&name)) {
            return Err("the plugin is off".into());
        }
        if Use::of(name).is_some_and(|u| !p.about.uses(u)) {
            return Err(format!("{name} is not in this plugin's \"uses\""));
        }
        let args = Args(name, args);
        match name {
            "log" => {
                let text = args.value(0);
                let text = text.as_str().map_or_else(|| text.to_string(), String::from);
                store::log(&format!("{}: {}", p.name, text.chars().take(2000).collect::<String>()));
            }
            "get" => return p.saved.get(&args.get::<String>(0, "key")?),
            "set" => p.saved.set(&args.get::<String>(0, "key")?, args.value(1))?,
            "setting" => return p.saved.setting(&args.get::<String>(0, "key")?),
            "notify" => {
                let text: String = args.get(0, "text")?;
                (self.out)(News::Toast(format!("{}: {}", p.name, text.chars().take(500).collect::<String>())));
            }
            "theme" => {
                p.paint(args.get(0, "colours")?);
                let _ = self.host.send(Do::Show);
            }
            "tool" => self.tool(&p, &args)?,
            "every" => self.every(&args)?,
            _ => return Err(format!("there is no call named {name}")),
        }
        Ok(Value::Null)
    }
}

impl Caller {
    fn tool(&self, p: &Plugin, args: &Args) -> Result<(), String> {
        let takes = if args.value(2).as_object().is_some_and(|o| !o.is_empty()) {
            args.get(2, "inputs")?
        } else {
            Default::default()
        };
        let tool =
            Tool::new(args.get(0, "name")?, args.get(1, "description")?, takes).map_err(|e| format!("tool: {e}"))?;
        let has = |o: &Arc<Plugin>| o.name != p.name && o.tools().iter().any(|t| t.name == tool.name);
        if let Some(o) = self.shared.list().iter().find(|o| has(o)) {
            return Err(format!("{} already has a tool {}", o.name, tool.name));
        }
        p.offer(tool);
        let _ = self.host.send(Do::Show);
        Ok(())
    }

    fn every(&self, args: &Args) -> Result<(), String> {
        let seconds: f64 = args.get(0, "seconds")?;
        if !(0.1..=86400.0).contains(&seconds) {
            return Err("every needs 0.1 to 86400 seconds".into());
        }
        let (id, plugin) = (args.value(1), self.plugin.clone());
        thread::spawn(move || {
            loop {
                thread::sleep(Duration::from_secs_f64(seconds));
                let Some(p) = plugin.upgrade().filter(|p| p.alive()) else { return };
                let Some(r) = p.runner() else { continue };
                drop(p);
                if let Err(e) = r.ask("timer", id.clone(), ASK) {
                    store::log(&format!("timer: {e}"));
                }
            }
        });
        Ok(())
    }
}
