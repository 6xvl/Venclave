//! What Codex asks: whether a step may happen, and for the tools of the plugins.
use super::speech::{Kind, State, command, text};
use crate::{
    engines::{Event, Host, in_folder},
    plugins::Step,
    schema::{Ask, Item, Mode},
};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    path::Path,
    sync::{Arc, mpsc::Sender},
    thread,
};

pub struct Asked {
    pub host: Host,
    pub back: Sender<Value>,
    pub state: Arc<Mutex<State>>,
}

impl Asked {
    /// `steps`: what Codex said this is about. Plugins can take their time, so nothing else waits for them.
    pub fn answer(self, m: &Value, steps: Option<Vec<(String, Value)>>, mode: Mode, cwd: String) {
        let (id, p) = (m["id"].clone(), m["params"].clone());
        let result = match m["method"].as_str().unwrap_or("") {
            "item/tool/call" => {
                thread::spawn(move || self.call(id, &p, &cwd));
                return;
            }
            "item/commandExecution/requestApproval" => {
                let steps = steps.unwrap_or_else(|| vec![command(&text(&p["command"]))]);
                return self.check(id, Kind::Step, steps, mode, cwd);
            }
            "item/fileChange/requestApproval" => {
                // Without knowing the files nobody can agree to it.
                return self.check(id, Kind::Step, steps.unwrap_or_default(), mode, cwd);
            }
            // Only a plain yes or no can be given here.
            "mcpServer/elicitation/request"
                if p["mode"] == "form"
                    && p["requestedSchema"]["properties"].as_object().is_none_or(|f| f.is_empty()) =>
            {
                let step =
                    (format!("mcp__{}", text(&p["serverName"])), json!({"asks": p["message"], "about": p["_meta"]}));
                return self.check(id, Kind::Server, vec![step], mode, cwd);
            }
            "mcpServer/elicitation/request" => json!({"action": "decline", "content": null, "_meta": null}),
            "item/tool/requestUserInput" => json!({"answers": {}}),
            "item/permissions/requestApproval" => json!({"permissions": {}, "scope": "turn"}),
            other => {
                let error = json!({"code": -32601, "message": format!("not supported: {other}")});
                let _ = self.back.send(json!({"id": id, "error": error}));
                return;
            }
        };
        let _ = self.back.send(json!({"id": id, "result": result}));
    }

    /// A tool of a plugin. Codex doesn't ask before it, so the plugins that watch steps see it here, under the name it
    /// has in Claude Code.
    fn call(&self, id: Value, p: &Value, cwd: &str) {
        let (plugins, tool) = (&self.host.plugins, text(&p["tool"]));
        let input = if p["arguments"].is_object() { p["arguments"].clone() } else { json!({}) };
        let step = |input| Step { name: format!("mcp__plugins__{tool}"), input, cwd: cwd.into() };
        let said = catch_unwind(AssertUnwindSafe(|| {
            let input = plugins.before(step(input.clone()))?.unwrap_or(input);
            let said = plugins.call_tool(&tool, input.clone())?;
            let more = plugins.after(step(input), said.clone());
            Ok(more.map_or(said.clone(), |more| format!("{said}\n\n{more}")))
        }));
        let said = said.unwrap_or_else(|_| Err("something went wrong inside Venclave, so it was stopped".into()));
        let good = said.is_ok();
        let parts = json!([{"type": "inputText", "text": said.unwrap_or_else(|e| e)}]);
        let _ = self.back.send(json!({"id": id, "result": {"contentItems": parts, "success": good}}));
    }

    /// First the plugins, then the chat's mode, then the user.
    fn check(self, id: Value, kind: Kind, steps: Vec<(String, Value)>, mode: Mode, cwd: String) {
        let id = id.to_string();
        self.state.lock().open.insert(id.clone(), kind);
        thread::spawn(move || {
            let look = || steps.iter().try_for_each(|s| self.before(s, &cwd));
            let seen = catch_unwind(AssertUnwindSafe(look))
                .unwrap_or_else(|_| Err("Venclave could not check this step, so it was stopped.".into()));
            let files = steps.iter().all(|s| in_folder(&s.0, &s.1, Path::new(&cwd)));
            let yes = match mode {
                _ if seen.is_err() || steps.is_empty() => Some(false),
                Mode::Bypass => Some(true),
                Mode::Edit if files => Some(true),
                Mode::Plan => Some(false),
                Mode::Edit | Mode::Ask => None,
            };
            if let Err(text) = seen {
                (self.host.tell)(Event::Item(Item::Note { text, error: true }));
            }
            if let Some(yes) = yes {
                if let Some(v) = self.state.lock().answer(&id, yes) {
                    let _ = self.back.send(v);
                }
                return;
            }
            let (name, input) = match <[_; 1]>::try_from(steps) {
                Ok([one]) => one,
                Err(all) => ("Edit".into(), all.into_iter().map(|(n, i)| json!({"name": n, "input": i})).collect()),
            };
            // Held, so that it can't be withdrawn before it was asked.
            let state = self.state.lock();
            if state.open.contains_key(&id) {
                (self.host.tell)(Event::Ask(Ask { id, name, input }));
            }
        });
    }
    fn before(&self, (name, input): &(String, Value), cwd: &str) -> Result<(), String> {
        let step = Step { name: name.clone(), input: input.clone(), cwd: cwd.into() };
        match self.host.plugins.before(step)? {
            // Codex takes a yes or a no, but no other step.
            Some(_) => {
                Err(format!("A plugin wanted to change this step ({name}). Codex can't do that, so it was stopped."))
            }
            None => Ok(()),
        }
    }
}
