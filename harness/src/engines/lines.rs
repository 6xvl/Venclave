//! A program that speaks JSON both ways, one line each, for as long as the chat runs.
use crate::base::process::{self, Job};
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    process::Command,
    sync::{
        Arc,
        mpsc::{Sender, channel},
    },
    thread,
    time::Duration,
};

const GOODBYE: Duration = Duration::from_secs(3);

pub struct Lines {
    /// Null closes its input.
    to: Sender<Value>,
    job: Arc<Job>,
}

impl Lines {
    /// `listen` gets the way back and makes what hears every line. `gone` hears why it ended, whatever happens.
    pub fn start<F: FnMut(&Value)>(
        c: Command,
        name: &'static str,
        listen: impl FnOnce(Sender<Value>) -> F + Send + 'static,
        gone: impl FnOnce(String) + Send + 'static,
    ) -> Result<Lines, String> {
        let mut child = process::start(c).map_err(|e| format!("{name} did not start: {e}"))?;
        let (to, from) = channel::<Value>();
        let mut stdin = child.stdin;
        thread::spawn(move || {
            for v in from {
                if v.is_null() || writeln!(stdin, "{v}").and_then(|()| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let stderr = child.stderr;
        let errors = thread::spawn(move || {
            let mut said = String::new();
            let mut lines = BufReader::new(stderr);
            let _ = (&mut lines).take(2000).read_to_string(&mut said);
            let _ = std::io::copy(&mut lines, &mut std::io::sink());
            said
        });
        let (back, job, stdout) = (to.clone(), child.job.clone(), child.stdout);
        thread::spawn(move || {
            let read = catch_unwind(AssertUnwindSafe(|| {
                let mut hear = listen(back);
                let (mut lines, mut line) = (BufReader::new(stdout), Vec::new());
                while {
                    line.clear();
                    lines.read_until(b'\n', &mut line).is_ok_and(|n| n > 0)
                } {
                    if let Ok(m) = serde_json::from_slice::<Value>(&line) {
                        hear(&m);
                    }
                }
            }));
            if read.is_err() {
                job.kill();
            }
            let code = child.process.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
            let why = errors.join().unwrap_or_default().trim().to_string();
            gone(if why.is_empty() { format!("{name} ended (code {code})") } else { why });
        });
        Ok(Lines { to, job: child.job })
    }
    pub fn write(&self, v: Value) {
        let _ = self.to.send(v);
    }
    pub fn kill(&self) {
        self.job.kill();
    }
}

impl Drop for Lines {
    /// With its input closed it saves and ends by itself. If it doesn't, the job ends it.
    fn drop(&mut self) {
        self.write(Value::Null);
        let job = self.job.clone();
        thread::spawn(move || {
            thread::sleep(GOODBYE);
            job.kill();
        });
    }
}
