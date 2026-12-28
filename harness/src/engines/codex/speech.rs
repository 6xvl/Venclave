//! What Codex says and hears, line by line. Its steps get the names Claude's have, so that a plugin knows them.
use super::requests;
use crate::{
    engines::{Event, Host, Prompt, clip},
    plugins::Step,
    schema::{Item, Mode},
};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, mpsc::Sender},
    thread,
};

/// What it waits to hear: a yes or no to a step, or to a question of one of the user's own servers.
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Step,
    Server,
}

#[derive(Default)]
pub struct State {
    pub thread: Option<String>,
    effort: Option<String>,
    turn: Option<String>,
    /// Came before the conversation was open.
    waiting: Option<Prompt>,
    /// Stop was asked for before the turn had a name.
    stop: bool,
    /// Its questions without an answer.
    pub open: HashMap<String, Kind>,
}

impl State {
    pub fn begin(&mut self, prompt: Prompt) -> Option<Value> {
        (self.turn, self.stop) = (None, false);
        let Some(thread) = &self.thread else {
            self.waiting = Some(prompt);
            return None;
        };
        let picture = |p: &crate::engines::Picture| json!({"type": "image", "url": format!("data:{};base64,{}", p.kind, p.base64)});
        let mut input: Vec<Value> = prompt.pictures.iter().map(picture).collect();
        if !prompt.text.trim().is_empty() {
            input.push(json!({"type": "text", "text": prompt.text, "text_elements": []}));
        }
        let p = json!({"threadId": thread, "input": input, "effort": self.effort, "summary": "auto"});
        Some(json!({"id": "turn", "method": "turn/start", "params": p}))
    }
    pub fn interrupt(&mut self) -> Option<Value> {
        self.stop = true;
        let p = json!({"threadId": self.thread.as_ref()?, "turnId": self.turn.as_ref()?});
        Some(json!({"id": "stop", "method": "turn/interrupt", "params": p}))
    }
    /// None: it no longer waits for this.
    pub fn answer(&mut self, id: &str, yes: bool) -> Option<Value> {
        let result = match self.open.remove(id)? {
            Kind::Step => json!({"decision": if yes { "accept" } else { "decline" }}),
            Kind::Server if yes => json!({"action": "accept", "content": {}, "_meta": null}),
            Kind::Server => json!({"action": "decline", "content": null, "_meta": null}),
        };
        Some(json!({"id": serde_json::from_str::<Value>(id).ok()?, "result": result}))
    }
}

pub struct Reader {
    host: Host,
    back: Sender<Value>,
    state: Arc<Mutex<State>>,
    mode: Mode,
    cwd: String,
    /// The steps that have begun, by Codex's own id.
    steps: HashMap<String, Vec<(String, Value)>>,
}

impl Reader {
    pub fn new(
        host: Host,
        back: Sender<Value>,
        state: Arc<Mutex<State>>,
        mode: Mode,
        cwd: String,
        effort: Option<String>,
    ) -> Self {
        state.lock().effort = effort;
        Reader { host, back, state, mode, cwd, steps: HashMap::new() }
    }

    pub fn got(&mut self, m: &Value) {
        let (method, p) = (m["method"].as_str().unwrap_or(""), &m["params"]);
        if method.is_empty() {
            return self.reply(m);
        }
        if !m["id"].is_null() {
            let steps = self.steps.get(p["itemId"].as_str().unwrap_or("")).cloned();
            let all = requests::Asked { host: self.host.clone(), back: self.back.clone(), state: self.state.clone() };
            return all.answer(m, steps, self.mode, self.cwd.clone());
        }
        // A helper the agent started has a conversation of its own. Its steps are shown, what it says isn't.
        let own = self.state.lock().thread.as_deref() == p["threadId"].as_str();
        let tell = &self.host.tell;
        match method {
            "item/started" => self.started(&p["item"]),
            "item/completed" => self.completed(&p["item"], own),
            "item/agentMessage/delta" if own => tell(Event::Delta(text(&p["delta"]))),
            "item/reasoning/summaryTextDelta" if own => tell(Event::Thinks(text(&p["delta"]))),
            "item/reasoning/summaryPartAdded" if own => tell(Event::Thinks("\n\n".into())),
            "serverRequest/resolved" => {
                let id = p["requestId"].to_string();
                if self.state.lock().open.remove(&id).is_some() {
                    tell(Event::Withdrawn(id));
                }
            }
            "thread/tokenUsage/updated" if own => {
                let (u, number) = (&p["tokenUsage"], |v: &Value| v.as_f64().unwrap_or(0.) as f32);
                let (used, room) = (number(&u["last"]["totalTokens"]), number(&u["modelContextWindow"]));
                if used > 0. && room > 0. {
                    tell(Event::Context((used / room).min(1.)));
                }
            }
            "turn/started" if own => self.named(&p["turn"]["id"]),
            "turn/completed" if own => {
                self.state.lock().turn = None;
                self.steps.clear();
                let failed = p["turn"]["status"] == "failed";
                tell(Event::End(failed.then(|| error(&p["turn"]["error"]))));
            }
            _ => {}
        }
    }

    fn reply(&mut self, m: &Value) {
        let failed = m["error"].is_object().then(|| error(&m["error"]));
        match (m["id"].as_str().unwrap_or(""), failed) {
            ("hello" | "open", Some(e)) => {
                self.state.lock().waiting = None;
                (self.host.tell)(if e.contains("no rollout found") { Event::Lost(e) } else { Event::End(Some(e)) });
                let _ = self.back.send(Value::Null); // of no use any more: the next message gets a new one
            }
            ("open", None) => {
                let id = text(&m["result"]["thread"]["id"]);
                (self.host.tell)(Event::Session(id.clone()));
                let mut state = self.state.lock();
                state.thread = Some(id);
                let Some(prompt) = state.waiting.take() else { return };
                if state.stop {
                    (self.host.tell)(Event::End(None));
                } else if let Some(v) = state.begin(prompt) {
                    let _ = self.back.send(v);
                }
            }
            ("turn", Some(e)) => (self.host.tell)(Event::End(Some(e))),
            ("turn", None) => self.named(&m["result"]["turn"]["id"]),
            _ => {}
        }
    }
    fn named(&self, turn: &Value) {
        let mut state = self.state.lock();
        state.turn = Some(text(turn));
        if state.stop
            && let Some(v) = state.interrupt()
        {
            let _ = self.back.send(v);
        }
    }

    fn started(&mut self, i: &Value) {
        let steps = steps(i);
        if steps.is_empty() {
            return;
        }
        let id = text(&i["id"]);
        for (n, (name, input)) in steps.iter().enumerate() {
            (self.host.tell)(Event::Item(Item::Step { id: part(&id, n), name: name.clone(), input: input.clone() }));
        }
        self.steps.insert(id, steps);
    }

    fn completed(&mut self, i: &Value, own: bool) {
        let tell = &self.host.tell;
        match i["type"].as_str().unwrap_or("") {
            "agentMessage" if own && !text(&i["text"]).trim().is_empty() => {
                tell(Event::Item(Item::Text { text: text(&i["text"]) }));
            }
            "reasoning" if own => {
                let parts = i["summary"].as_array().into_iter().flatten().map(text);
                let text = parts.collect::<Vec<_>>().join("\n\n");
                if !text.trim().is_empty() {
                    tell(Event::Item(Item::Thought { text }));
                }
            }
            _ => {}
        }
        let id = text(&i["id"]);
        let Some(steps) = self.steps.remove(&id) else { return };
        let (said, error) = result(i);
        for n in 0..steps.len() {
            tell(Event::Item(Item::Result { id: part(&id, n), text: clip(said.clone()), error }));
        }
        if i["type"] == "dynamicToolCall" {
            return;
        }
        // Codex takes no remarks about a step, so what the plugins say to it is not passed on.
        let (plugins, cwd) = (self.host.plugins.clone(), self.cwd.clone());
        thread::spawn(move || {
            for (name, input) in steps {
                plugins.after(Step { name, input, cwd: cwd.clone() }, said.clone());
            }
        });
    }
}

pub fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").into()
}

fn part(id: &str, n: usize) -> String {
    if n == 0 { id.into() } else { format!("{id}/{n}") }
}

fn error(e: &Value) -> String {
    let (said, more) = (text(&e["message"]), text(&e["additionalDetails"]));
    let all = [said, more].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
    if all.is_empty() { "Codex could not go on".into() } else { all }
}

/// An item as the steps it stands for: a patch is one for every file.
fn steps(i: &Value) -> Vec<(String, Value)> {
    let one = |name: &str, input| vec![(name.to_string(), input)];
    match i["type"].as_str().unwrap_or("") {
        "commandExecution" => vec![command(&text(&i["command"]))],
        "fileChange" => {
            let change = |c: &Value| {
                let name = match c["kind"]["type"].as_str() {
                    Some("add") => "Write",
                    Some("delete") => "Delete",
                    _ => "Edit",
                };
                let mut input =
                    json!({"file_path": c["path"], if name == "Write" { "content" } else { "diff" }: c["diff"]});
                if let Some(to) = c["kind"]["move_path"].as_str() {
                    input["moved_to"] = json!(to);
                }
                (name.to_string(), input)
            };
            i["changes"].as_array().into_iter().flatten().map(change).collect()
        }
        "mcpToolCall" => one(&format!("mcp__{}__{}", text(&i["server"]), text(&i["tool"])), i["arguments"].clone()),
        "dynamicToolCall" => one(&text(&i["tool"]), i["arguments"].clone()),
        "webSearch" => one("WebSearch", json!({"query": i["query"]})),
        _ => vec![],
    }
}

/// Without the shell around it: `powershell.exe -Command 'dir'` is `dir`.
pub fn command(whole: &str) -> (String, Value) {
    let words = words(whole).unwrap_or_default();
    let shell = |w: &String| Path::new(w).file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let flags = ["-command", "-c", "-lc", "/c"];
    let (name, line) = match words.as_slice() {
        [first, .., flag, line] if flags.contains(&flag.to_lowercase().as_str()) => match shell(first).as_str() {
            "powershell" | "pwsh" => ("PowerShell", line.as_str()),
            "bash" | "sh" | "zsh" | "cmd" => ("Bash", line.as_str()),
            _ => ("Bash", whole),
        },
        _ => ("Bash", whole),
    };
    (name.into(), json!({"command": line}))
}

/// The words of a command as Codex writes them, which is for a Unix shell. None if a quote doesn't end.
fn words(line: &str) -> Option<Vec<String>> {
    let (mut all, mut word, mut quote) = (vec![], None::<String>, None);
    let mut rest = line.chars().peekable();
    while let Some(c) = rest.next() {
        match (quote, c) {
            (Some(q), _) if c == q => quote = None,
            (Some('"'), '\\') if rest.peek().is_some_and(|n| "\\\"$`".contains(*n)) => {
                word.get_or_insert_default().push(rest.next()?)
            }
            (None, '\\') => word.get_or_insert_default().push(rest.next()?),
            (None, '\'' | '"') => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            (None, _) if c.is_whitespace() => all.extend(word.take()),
            _ => word.get_or_insert_default().push(c),
        }
    }
    all.extend(word);
    quote.is_none().then_some(all)
}

fn result(i: &Value) -> (String, bool) {
    let bad = matches!(i["status"].as_str(), Some("failed" | "declined"));
    let texts = |v: &Value| -> String {
        let one = |c: &Value| c["text"].as_str().map_or_else(|| format!("[{}]", text(&c["type"])), String::from);
        v.as_array().into_iter().flatten().map(one).collect::<Vec<_>>().join("\n")
    };
    let said = match i["type"].as_str().unwrap_or("") {
        "commandExecution" => text(&i["aggregatedOutput"]),
        "mcpToolCall" if i["error"].is_object() => error(&i["error"]),
        "mcpToolCall" => texts(&i["result"]["content"]),
        "dynamicToolCall" => texts(&i["contentItems"]),
        _ => String::new(),
    };
    let said = if said.is_empty() && i["status"] == "declined" { "not allowed".into() } else { said };
    (said, bad || i["success"] == false || i["exitCode"].as_i64().is_some_and(|c| c != 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_shown_without_its_shell() {
        let shown = |c: &str| {
            let (name, input) = command(c);
            format!("{name}: {}", input["command"].as_str().unwrap())
        };
        let shell = r#""C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command "#;
        assert_eq!(shown(&format!("{shell}'echo hi'")), "PowerShell: echo hi");
        assert_eq!(shown(&format!(r#"{shell}"Get-Content 'E:\\a b'""#)), r"PowerShell: Get-Content 'E:\a b'");
        assert_eq!(shown(&format!(r#"{shell}'say "'"it's"'"'"#)), r#"PowerShell: say "it's""#);
        assert_eq!(shown("bash -lc 'rm -rf ~'"), "Bash: rm -rf ~");
        assert_eq!(shown("git status"), "Bash: git status");
        assert_eq!(shown("git push --force -c x"), "Bash: git push --force -c x");
        assert_eq!(shown("powershell -Command 'not ended"), "Bash: powershell -Command 'not ended");
    }
}
