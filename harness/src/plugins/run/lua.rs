//! Lua 5.4. It can't reach the PC's files or programs, only what the harness offers.
use super::{Calls, Request, Runner, Said};
use mlua::{HookTriggers, Lua, LuaOptions, LuaSerdeExt, MultiValue, StdLib, VmState};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    sync::{
        Arc,
        mpsc::{Receiver, Sender, channel},
    },
    thread,
    time::{Duration, Instant},
};

const MEMORY: usize = 256 << 20;
const STACK: usize = 4 << 20;
const GRACE: Duration = Duration::from_millis(500);
/// Those with a _ get a nicer form in prelude.lua.
const CALLS: [&str; 8] = ["log", "get", "set", "setting", "notify", "theme", "_every", "_tool"];

pub fn start(
    name: &str,
    file: &Path,
    calls: Arc<dyn Calls>,
    broke: impl Fn(String) + Send + 'static,
) -> Result<Runner, String> {
    let source = fs::read_to_string(file).map_err(|e| e.to_string())?;
    let lua = world(calls).map_err(|e| short(&e))?;
    let (to, requests) = channel::<Request>();
    let (work, todo) = channel::<Request>();
    let run = move || {
        for r in todo {
            let end = Instant::now() + r.within;
            let _ = r.answer.send(handle(&lua, &source, &r, end));
        }
    };
    let thread = thread::Builder::new().name(format!("lua {name}")).stack_size(STACK);
    thread.spawn(run).map_err(|e| e.to_string())?;
    thread::spawn(move || serve(requests, work, broke));
    Ok(Runner { to, job: None })
}

/// Passes on one request after the other and looks at the clock. Lua's own limit ends nearly everything that takes too
/// long; a single slow library call it can't, and is then left behind.
fn serve(requests: Receiver<Request>, work: Sender<Request>, broke: impl Fn(String)) {
    for r in requests {
        let Request { event, data, within, answer } = r;
        let (stopping, (reply, wait)) = (event == "stop", channel());
        let since = Instant::now();
        let _ = work.send(Request { event, data, within, answer: reply });
        let said = wait.recv_timeout(within + GRACE).unwrap_or_else(|_| Err("it took too long".into()));
        let late = since.elapsed() > within && said.is_err();
        // First known as broken, then answered: whoever asked must not find it still running.
        if let (true, false, Err(e)) = (late, stopping, &said) {
            broke(e.clone());
        }
        let _ = answer.send(said);
        if late || stopping {
            return;
        }
    }
}

fn world(calls: Arc<dyn Calls>) -> mlua::Result<Lua> {
    let libraries = StdLib::TABLE | StdLib::STRING | StdLib::MATH | StdLib::UTF8 | StdLib::COROUTINE | StdLib::OS;
    let lua = Lua::new_with(libraries, LuaOptions::default())?;
    lua.set_memory_limit(MEMORY)?;
    let api = lua.create_table()?;
    for name in CALLS {
        let calls = calls.clone();
        let call = move |lua: &Lua, args: MultiValue| {
            let args = args.into_iter().map(|a| json_of(lua, a)).collect::<mlua::Result<_>>()?;
            let v = calls.call(name.trim_start_matches('_'), args).map_err(mlua::Error::runtime)?;
            if v.is_null() { Ok(mlua::Value::Nil) } else { lua.to_value(&v) }
        };
        api.set(name, lua.create_function(call)?)?;
    }
    lua.globals().set("venclave", api)?;
    lua.load(include_str!("prelude.lua")).set_name("=venclave").exec()?;
    Ok(lua)
}

fn json_of(lua: &Lua, v: mlua::Value) -> mlua::Result<Value> {
    use mlua::Value::*;
    match v {
        Table(_) | String(_) | Number(_) | Integer(_) | Boolean(_) | Nil => lua.from_value(v),
        _ => Ok(json!(v.to_string()?)),
    }
}

fn handle(lua: &Lua, source: &str, r: &Request, end: Instant) -> Said {
    let run = || -> mlua::Result<Value> {
        lua.set_global_hook(HookTriggers::new().every_nth_instruction(10_000), move |_, _| {
            if Instant::now() > end { Err(mlua::Error::runtime("it took too long")) } else { Ok(VmState::Continue) }
        })?;
        if r.event == "start" {
            return lua.load(source).set_name("=index.lua").exec().map(|()| Value::Null);
        }
        let event: mlua::Function = lua.globals().get::<mlua::Table>("venclave")?.get("_event")?;
        lua.from_value(event.call((r.event.as_str(), lua.to_value(&r.data)?))?)
    };
    run().map_err(|e| short(&e))
}

fn short(e: &mlua::Error) -> String {
    e.to_string().lines().next().unwrap_or("").trim_start_matches("runtime error: ").to_string()
}
