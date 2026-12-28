//! A plugin in a process. It speaks the messages described in Venclave's src\tools\languages\process.js:
//! to it { event, id, data }, from it { done, result | error } and { call, id, args }, a line of JSON each.
use super::{Calls, Request, Runner, Said};
use crate::base::{
    process::{self, Job},
    store::log,
};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command},
    sync::{
        Arc, Mutex,
        mpsc::{Receiver, RecvTimeoutError, Sender, TryRecvError, channel},
    },
    thread,
    time::{Duration, Instant},
};

const LINE_MAX: u64 = 8 << 20;

pub fn start(
    name: &str,
    c: Command,
    calls: Arc<dyn Calls>,
    broke: impl Fn(String) + Send + 'static,
) -> Result<Runner, String> {
    let started = process::start(c).map_err(|e| e.to_string())?;
    let (to_write, writing) = channel::<Value>();
    let mut stdin = started.stdin;
    // A plugin that doesn't read must not hold up whoever writes to it.
    thread::spawn(move || {
        for v in writing {
            if writeln!(stdin, "{v}").and_then(|()| stdin.flush()).is_err() {
                return;
            }
        }
    });

    let last = Arc::new(Mutex::new(String::new()));
    let (keep, mut printed) = (last.clone(), Printed::new(name));
    let errors = thread::spawn(move || {
        for l in lines(started.stderr) {
            if let Ok(mut last) = keep.lock() {
                *last = l.chars().take(300).collect();
            }
            printed.log(&l);
        }
    });

    let (done, answers) = channel();
    let (reply, mut printed) = (to_write.clone(), Printed::new(name));
    thread::spawn(move || {
        for l in lines(started.stdout) {
            let m = serde_json::from_str::<Value>(&l).unwrap_or(Value::Null);
            if let Some(id) = m["done"].as_u64() {
                let said = match m.get("error") {
                    Some(e) => Err(e.as_str().map_or_else(|| e.to_string(), String::from)),
                    None => Ok(m["result"].clone()),
                };
                if done.send((id, said)).is_err() {
                    return;
                }
            } else if let Some(call) = m["call"].as_str() {
                let said = calls.call(call, m["args"].as_array().cloned().unwrap_or_default());
                let _ = reply.send(match said {
                    Ok(v) => json!({"id": m["id"], "result": v}),
                    Err(e) => json!({"id": m["id"], "error": e}),
                });
            } else {
                printed.log(&l);
            }
        }
    });

    let (to, requests) = channel();
    let end = End { job: started.job.clone(), child: started.process, errors, last };
    thread::spawn(move || serve(requests, answers, to_write, end, broke));
    Ok(Runner { to, job: Some(started.job) })
}

fn serve(
    requests: Receiver<Request>,
    answers: Receiver<(u64, Said)>,
    to_write: Sender<Value>,
    end: End,
    broke: impl Fn(String),
) {
    let mut id = 0;
    while let Some(r) = next(&requests, &answers) {
        id += 1;
        let _ = to_write.send(json!({"event": r.event, "id": id, "data": r.data}));
        let stopping = r.event == "stop";
        match answer(&answers, id, r.within) {
            Ok(said) => drop(r.answer.send(said)),
            Err(e) => {
                let hung = (e == RecvTimeoutError::Timeout).then(|| {
                    format!("no answer to \"{}\" for {} seconds, so it was ended", r.event, r.within.as_secs())
                });
                let why = end.now(hung);
                // First known as broken, then answered: whoever asked must not find it still running.
                if !stopping {
                    broke(why.clone());
                }
                let _ = r.answer.send(Err(why));
                return;
            }
        }
        if stopping {
            break;
        }
    }
    broke(end.now(None));
}

/// The next request, or None once the plugin is gone or nobody can ask it any more.
fn next(requests: &Receiver<Request>, answers: &Receiver<(u64, Said)>) -> Option<Request> {
    loop {
        match requests.recv_timeout(Duration::from_millis(500)) {
            Ok(r) => return Some(r),
            Err(RecvTimeoutError::Disconnected) => return None,
            Err(RecvTimeoutError::Timeout) => {
                if answers.try_recv().is_err_and(|e| e == TryRecvError::Disconnected) {
                    return None;
                }
            }
        }
    }
}

fn answer(answers: &Receiver<(u64, Said)>, id: u64, within: Duration) -> Result<Said, RecvTimeoutError> {
    let end = Instant::now() + within;
    loop {
        let (of, said) = answers.recv_timeout(end.saturating_duration_since(Instant::now()))?;
        if of == id {
            return Ok(said);
        }
    }
}

struct End {
    job: Arc<Job>,
    child: Child,
    errors: thread::JoinHandle<()>,
    last: Arc<Mutex<String>>,
}

impl End {
    /// Ends it and says why it did.
    fn now(mut self, hung: Option<String>) -> String {
        self.job.kill();
        let code = self.child.wait().ok().and_then(|s| s.code()).filter(|c| *c != 0 && *c != 1);
        let _ = self.errors.join();
        hung.unwrap_or_else(|| {
            let last = self.last.lock().map(|l| l.clone()).unwrap_or_default();
            let code = code.map_or(String::new(), |c| format!(" (code {c})"));
            format!("it ended by itself{code}{}{last}", if last.is_empty() { "" } else { ": " })
        })
    }
}

pub fn lines(from: impl Read) -> impl Iterator<Item = String> {
    let mut from = BufReader::new(from);
    std::iter::from_fn(move || {
        let mut l = Vec::new();
        // A line without an end can't grow for ever.
        (&mut from).take(LINE_MAX).read_until(b'\n', &mut l).ok().filter(|n| *n > 0)?;
        Some(String::from_utf8_lossy(&l).trim_end().to_string())
    })
}

/// What it prints goes to the log, at most 100 lines a second.
struct Printed {
    name: String,
    since: Instant,
    count: u32,
}

impl Printed {
    fn new(name: &str) -> Printed {
        Printed { name: name.into(), since: Instant::now(), count: 0 }
    }
    fn log(&mut self, line: &str) {
        if self.since.elapsed() > Duration::from_secs(1) {
            (self.since, self.count) = (Instant::now(), 0);
        }
        self.count += 1;
        match self.count {
            ..=100 if !line.is_empty() => {
                log(&format!("{}: {}", self.name, line.chars().take(2000).collect::<String>()))
            }
            101 => log(&format!("{}: (more is left out)", self.name)),
            _ => {}
        }
    }
}
