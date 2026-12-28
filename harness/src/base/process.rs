//! Programs the harness starts. Each lives in a Windows job: when the harness ends, or drops it, the program and
//! everything it started end too.
use std::{
    ffi::OsStr,
    io,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, Stdio},
    sync::Arc,
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    System::JobObjects::*,
};

const NO_CONSOLE: u32 = 0x0800_0000;

pub struct Job(HANDLE);
// A job handle can be used from any thread.
unsafe impl Send for Job {}
unsafe impl Sync for Job {}

impl Job {
    fn around(child: &Child) -> io::Result<Job> {
        unsafe {
            let job = Job(CreateJobObjectW(std::ptr::null(), std::ptr::null()));
            if job.0.is_null() {
                return Err(io::Error::last_os_error());
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let (kind, size) = (JobObjectExtendedLimitInformation, size_of_val(&limits) as u32);
            if SetInformationJobObject(job.0, kind, (&raw const limits).cast(), size) == 0
                || AssignProcessToJobObject(job.0, child.as_raw_handle()) == 0
            {
                return Err(io::Error::last_os_error());
            }
            Ok(job)
        }
    }
    pub fn kill(&self) {
        unsafe { TerminateJobObject(self.0, 1) };
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

/// A started program and its three streams.
pub struct Started {
    pub process: Child,
    pub job: Arc<Job>,
    pub stdin: ChildStdin,
    pub stdout: ChildStdout,
    pub stderr: ChildStderr,
}

pub fn command(program: impl AsRef<OsStr>) -> Command {
    let mut c = Command::new(program);
    c.creation_flags(NO_CONSOLE);
    c
}

pub fn start(mut c: Command) -> io::Result<Started> {
    let mut process = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
    let job = Job::around(&process).inspect_err(|_| {
        let _ = process.kill();
    })?;
    match (process.stdin.take(), process.stdout.take(), process.stderr.take()) {
        (Some(stdin), Some(stdout), Some(stderr)) => Ok(Started { process, job: Arc::new(job), stdin, stdout, stderr }),
        _ => Err(io::Error::other("it has no streams")),
    }
}

/// A program by name: on PATH, or where Venclave's own config.json says it is.
pub fn find(name: &str) -> Result<PathBuf, String> {
    let on_path = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .filter(|d| !d.ends_with("WindowsApps")) // the Store's stand-ins only open the Store
        .map(|d| d.join(format!("{name}.exe")))
        .find(|f| f.is_file());
    if let Some(f) = on_path {
        return Ok(f);
    }
    let config = Path::new(&std::env::var_os("APPDATA").unwrap_or_default()).join("Venclave/config.json");
    let known = std::fs::read_to_string(config)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(t.trim_start_matches('\u{feff}')).ok())
        .and_then(|v| v[name].as_str().map(PathBuf::from));
    known.filter(|f| f.is_file()).ok_or_else(|| format!("{name} is not installed, or not on PATH"))
}
