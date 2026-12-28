//! What Claude Code says and hears, line by line.
use super::{TOOLS, requests};
use crate::{
    engines::{Event, Host, Prompt, clip, in_folder},
    schema::{Ask, Item, Mode},
};
use serde_json::{Value, json};
use std::{path::PathBuf, sync::mpsc::Sender};

pub fn message(p: &Prompt) -> Value {
    let source = |kind, data| json!({"type": "image", "source": {"type": "base64", "media_type": kind, "data": data}});
    let mut parts: Vec<Value> = p.pictures.iter().map(|x| source(x.kind, &x.base64)).collect();
    if !p.text.trim().is_empty() {
        parts.push(json!({"type": "text", "text": p.text}));
    }
    json!({"type": "user", "message": {"role": "user", "content": parts}, "parent_tool_use_id": null, "session_id": ""})
}

pub fn answer(ask: &Ask, yes: bool) -> Value {
    success(
        &ask.id,
        if yes {
            json!({"behavior": "allow", "updatedInput": ask.input})
        } else {
            json!({"behavior": "deny", "message": "The user said no to this step."})
        },
    )
}

pub fn success(request: &str, response: Value) -> Value {
    json!({"type": "control_response", "response": {"subtype": "success", "request_id": request, "response": response}})
}

/// Claude Code deletes old conversations.
pub fn lost(error: &str) -> bool {
    error.contains("No conversation found")
}

pub fn text(v: &Value) -> String {
    v.as_str().unwrap_or("").into()
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

pub struct Reader<F> {
    host: Host,
    back: Sender<Value>,
    learn: F,
    used: u64,
    /// Asks are answered by this mode, in this folder, as far as it says: Claude Code itself was kept from it.
    by: Option<(Mode, PathBuf)>,
}

impl<F: Fn(&str)> Reader<F> {
    pub fn new(host: Host, back: Sender<Value>, learn: F, by: Option<(Mode, PathBuf)>) -> Self {
        Reader { host, back, learn, used: 0, by }
    }

    pub fn got(&mut self, m: &Value) {
        let tell = self.host.tell.clone();
        let inner = !m["parent_tool_use_id"].is_null(); // a helper the agent started
        match m["type"].as_str().unwrap_or("") {
            "control_request" if m["request"]["subtype"] == "can_use_tool" => {
                let (id, r) = (text(&m["request_id"]), &m["request"]);
                let ask = Ask { id, name: text(&r["tool_name"]), input: r["input"].clone() };
                let yes = match &self.by {
                    Some((Mode::Bypass, _)) => Some(true),
                    Some((Mode::Edit, cwd)) => in_folder(&ask.name, &ask.input, cwd).then_some(true),
                    Some((Mode::Plan, _)) => Some(false),
                    Some((Mode::Ask, _)) | None => None,
                };
                match yes {
                    Some(yes) => drop(self.back.send(answer(&ask, yes))),
                    None => tell(Event::Ask(ask)),
                }
            }
            "control_request" => requests::answer(&self.host.plugins, &self.back, m),
            "control_cancel_request" => tell(Event::Withdrawn(text(&m["request_id"]))),
            "system" if m["subtype"] == "init" => {
                (self.learn)(m["model"].as_str().unwrap_or(""));
                tell(Event::Session(text(&m["session_id"])));
            }
            "stream_event" if !inner && m["event"]["delta"]["type"] == "text_delta" => {
                tell(Event::Delta(text(&m["event"]["delta"]["text"])))
            }
            "stream_event" if !inner && m["event"]["delta"]["type"] == "thinking_delta" => {
                tell(Event::Thinks(text(&m["event"]["delta"]["thinking"])))
            }
            "assistant" => {
                if !inner {
                    self.used = used(&m["message"]["usage"]);
                }
                for c in list(&m["message"]["content"]) {
                    match c["type"].as_str() {
                        Some("text") if !inner && !text(&c["text"]).trim().is_empty() => {
                            tell(Event::Item(Item::Text { text: text(&c["text"]) }))
                        }
                        Some("thinking") if !inner && !text(&c["thinking"]).trim().is_empty() => {
                            tell(Event::Item(Item::Thought { text: text(&c["thinking"]) }))
                        }
                        Some("tool_use") => {
                            let name = text(&c["name"]).replace(&format!("mcp__{TOOLS}__"), "");
                            tell(Event::Item(Item::Step { id: text(&c["id"]), name, input: c["input"].clone() }))
                        }
                        _ => {}
                    }
                }
            }
            "user" => {
                for c in list(&m["message"]["content"]).iter().filter(|c| c["type"] == "tool_result") {
                    let (id, text, error) = (text(&c["tool_use_id"]), result(&c["content"]), c["is_error"] == true);
                    tell(Event::Item(Item::Result { id, text, error }));
                }
            }
            "result" => {
                let models = m["modelUsage"].as_object().into_iter().flatten();
                let room = models.filter_map(|(_, u)| u["contextWindow"].as_u64()).max().unwrap_or(0);
                if room > 0 && self.used > 0 {
                    tell(Event::Context((self.used as f32 / room as f32).min(1.)));
                }
                let error = (m["is_error"] == true).then(|| error(m));
                tell(match error {
                    Some(e) if lost(&e) => Event::Lost(e),
                    e => Event::End(e),
                });
            }
            _ => {}
        }
    }
}

fn used(usage: &Value) -> u64 {
    let parts = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"];
    parts.iter().filter_map(|k| usage[k].as_u64()).sum()
}

fn error(m: &Value) -> String {
    let all = list(&m["errors"]).iter().map(text).collect::<Vec<_>>().join("\n");
    [text(&m["result"]), all, text(&m["subtype"])].into_iter().find(|s| !s.is_empty()).unwrap_or_default()
}

fn result(v: &Value) -> String {
    let part = |c: &Value| if c["type"] == "text" { text(&c["text"]) } else { format!("[{}]", text(&c["type"])) };
    let all = v.as_str().map_or_else(|| list(v).iter().map(part).collect::<Vec<_>>().join("\n"), String::from);
    clip(all)
}
