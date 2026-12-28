//! What Claude Code asks of the plugins: about steps before and after they happen, and for the tools they offer.
use super::{
    TOOLS,
    speech::{success, text},
};
use crate::plugins::{Plugins, Step};
use serde_json::{Value, json};
use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{Arc, mpsc::Sender},
    thread,
};

/// Plugins can take their time, so nothing else waits for them. There is an answer whatever happens: without one,
/// Claude Code would wait for ever.
pub fn answer(plugins: &Arc<Plugins>, back: &Sender<Value>, m: &Value) {
    let (plugins, back, id, r) = (plugins.clone(), back.clone(), text(&m["request_id"]), m["request"].clone());
    thread::spawn(move || {
        let said = catch_unwind(AssertUnwindSafe(|| match r["subtype"].as_str().unwrap_or("") {
            "mcp_message" => Ok(mcp(&plugins, &r["message"])),
            "hook_callback" if r["callback_id"] == "before" => Ok(before(&plugins, step(&r["input"]))),
            "hook_callback" => Ok(after(&plugins, step(&r["input"]), &r["input"]["tool_response"])),
            other => Err(format!("not supported: {other}")),
        }));
        let said = said.unwrap_or_else(|_| match r["callback_id"] == "before" {
            true => Ok(no("Venclave could not check this step, so it was stopped.")),
            false => Err("something went wrong inside Venclave".into()),
        });
        let _ = back.send(match said {
            Ok(v) => success(&id, v),
            Err(e) => {
                json!({"type": "control_response", "response": {"subtype": "error", "request_id": id, "error": e}})
            }
        });
    });
}

fn step(i: &Value) -> Step {
    Step { name: text(&i["tool_name"]), input: i["tool_input"].clone(), cwd: text(&i["cwd"]) }
}

fn no(why: &str) -> Value {
    let no = json!({"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": why});
    json!({"hookSpecificOutput": no})
}

fn before(plugins: &Plugins, step: Step) -> Value {
    match plugins.before(step) {
        Err(why) => no(&why),
        Ok(Some(input)) => json!({"hookSpecificOutput": {"hookEventName": "PreToolUse", "updatedInput": input}}),
        Ok(None) => json!({}),
    }
}

fn after(plugins: &Plugins, step: Step, result: &Value) -> Value {
    match plugins.after(step, result.as_str().map_or_else(|| result.to_string(), String::from)) {
        Some(add) => json!({"hookSpecificOutput": {"hookEventName": "PostToolUse", "additionalContext": add}}),
        None => json!({}),
    }
}

fn mcp(plugins: &Plugins, m: &Value) -> Value {
    let p = &m["params"];
    let result = match m["method"].as_str().unwrap_or("") {
        "initialize" => {
            let me = json!({"name": TOOLS, "version": "1"});
            json!({"protocolVersion": p["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": me})
        }
        "tools/list" => json!({"tools": plugins.tools()}),
        "tools/call" => {
            let input = if p["arguments"].is_object() { p["arguments"].clone() } else { json!({}) };
            let said = plugins.call_tool(&text(&p["name"]), input);
            let bad = said.is_err();
            json!({"content": [{"type": "text", "text": said.unwrap_or_else(|e| e)}], "isError": bad})
        }
        _ => json!({}),
    };
    let id = if m["id"].is_null() { json!(0) } else { m["id"].clone() };
    json!({"mcp_response": {"jsonrpc": "2.0", "id": id, "result": result}})
}
