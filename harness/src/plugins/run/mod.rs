//! Runs one plugin. Lua runs right here, in a small world of its own; the other languages are a process each. Either
//! way it gets one request after the other and has so long for each.
mod blood;
mod lua;
mod program;

use crate::{
    base::{process, process::Job, store},
    schema::Language,
};
use serde_json::Value;
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc,
        mpsc::{Sender, channel},
    },
    time::Duration,
};

const GOODBYE: Duration = Duration::from_millis(1500);
type Said = Result<Value, String>;

pub trait Calls: Send + Sync {
    fn call(&self, name: &str, args: Vec<Value>) -> Said;
}

struct Request {
    event: String,
    data: Value,
    within: Duration,
    answer: Sender<Said>,
}

/// A running plugin. Dropping the last one ends it.
pub struct Runner {
    to: Sender<Request>,
    job: Option<Arc<Job>>,
}

impl Runner {
    pub fn ask(&self, event: &str, data: Value, within: Duration) -> Said {
        let (answer, wait) = channel();
        self.to.send(Request { event: event.into(), data, within, answer }).map_err(|_| "it ended")?;
        wait.recv().unwrap_or_else(|_| Err("it ended".into()))
    }
    /// Lets it say goodbye, shortly, and ends it.
    pub fn stop(&self) {
        let (answer, wait) = channel();
        let _ = self.to.send(Request { event: "stop".into(), data: Value::Null, within: GOODBYE, answer });
        let _ = wait.recv_timeout(GOODBYE);
        if let Some(j) = &self.job {
            j.kill();
        }
    }
}

impl Drop for Runner {
    fn drop(&mut self) {
        if let Some(j) = &self.job {
            j.kill();
        }
    }
}

/// The parts of the other languages that run inside their processes.
const RUNNERS: [(&str, &str); 4] = [
    ("python.py", include_str!("../../../../src/tools/languages/runners/python.py")),
    ("wasm.js", include_str!("../../../../src/tools/languages/runners/wasm.js")),
    ("line.js", include_str!("../../../../src/tools/languages/runners/line.js")),
    ("javascript.js", include_str!("../../../runners/javascript.js")),
];

pub fn unpack(home: &Path) -> io::Result<()> {
    RUNNERS.iter().try_for_each(|(name, body)| store::write_changed(&home.join("runners").join(name), body.as_bytes()))
}

/// `broke` is told when it ends by itself or hangs.
pub fn start(
    name: &str,
    file: &Path,
    language: Language,
    home: &Path,
    calls: Arc<dyn Calls>,
    broke: impl Fn(String) + Send + 'static,
) -> Result<Runner, String> {
    let with = |program: &str, args: &[&str], runner: &str, file: &Path| -> Result<Command, String> {
        let mut c = process::command(process::find(program)?);
        c.args(args).arg(home.join("runners").join(runner)).arg(file);
        Ok(c)
    };
    let wasm = |file: &Path| with("node", &["--no-warnings"], "wasm.js", file);
    let mut c = match language {
        Language::Lua => return lua::start(name, file, calls, broke),
        Language::Python => with("python", &["-B", "-u"], "python.py", file)?,
        Language::JavaScript | Language::TypeScript => with("node", &[], "javascript.js", file)?,
        Language::Wasm => wasm(file)?,
        Language::Blood => wasm(&blood::compile(name, file, home)?)?,
        Language::Program => process::command(file),
    };
    // A folder of its own: a file written next to the source would look like an edit.
    let own: PathBuf = home.join("data").join(name);
    fs::create_dir_all(&own).map_err(|e| e.to_string())?;
    c.current_dir(&own).env("VENCLAVE_PLUGIN", name).env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
    c.env("VENCLAVE_DIR", file.parent().unwrap_or(file));
    program::start(name, c, calls, broke)
}
