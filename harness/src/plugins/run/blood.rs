//! Blood is compiled to WebAssembly the first time, and whenever the source changes. Without a compiler on the PC, an
//! index.wasm next to the source is used.
use super::program::lines;
use crate::base::{process, store::log};
use std::{
    collections::BTreeMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::Read,
    path::{Path, PathBuf},
    sync::mpsc::{RecvTimeoutError, channel},
    thread,
    time::Duration,
};

const COMPILE: Duration = Duration::from_secs(180);
const KIT: [(&str, &[u8]); 2] = [
    ("package.blood", include_bytes!("../../../../src/tools/languages/blood/package.blood")),
    ("venclave.blood", include_bytes!("../../../../src/tools/languages/blood/venclave.blood")),
];

pub fn compile(name: &str, file: &Path, home: &Path) -> Result<PathBuf, String> {
    let text = |e: std::io::Error| format!("Blood: {e}");
    let dir = file.parent().ok_or("it has no folder")?;
    let mut files: BTreeMap<String, Vec<u8>> = KIT.map(|(n, b)| (n.to_string(), b.to_vec())).into();
    for e in fs::read_dir(dir).map_err(text)?.flatten() {
        let n = e.file_name().to_string_lossy().to_string();
        if n.ends_with(".blood") {
            files.insert(n, fs::read(e.path()).map_err(text)?);
        }
    }
    let mut h = DefaultHasher::new();
    files.hash(&mut h);
    let work = home.join("cache").join(format!("blood-{name}"));
    let out = work.join(format!("{:016x}.wasm", h.finish()));
    if out.is_file() {
        return Ok(out);
    }
    let compiler = match process::find("blood") {
        Ok(b) => b,
        Err(e) => return Some(dir.join("index.wasm")).filter(|f| f.is_file()).ok_or(e),
    };
    let src = work.join("src");
    let _ = fs::remove_dir_all(&work);
    fs::create_dir_all(&src).map_err(text)?;
    for (n, b) in &files {
        fs::write(src.join(n), b).map_err(text)?;
    }

    log(&format!("{name}: compiling Blood"));
    let mut c = process::command(compiler);
    c.args(["build", "plugin", "--release", "--target", "wasm32-unknown-unknown", "--emit", "cdylib"]);
    c.args(["-o", "plugin.wasm"]).current_dir(&src);
    c.env("PATH", format!("{};C:\\Program Files\\LLVM\\bin", std::env::var("PATH").unwrap_or_default()));
    let mut started = process::start(c).map_err(text)?;
    drop(started.stdin);
    let (said, errors) = (all(started.stdout), all(started.stderr));
    let (done, watch) = channel::<()>();
    let job = started.job.clone();
    thread::spawn(move || {
        if watch.recv_timeout(COMPILE) == Err(RecvTimeoutError::Timeout) {
            job.kill();
        }
    });
    let ok = started.process.wait().is_ok_and(|s| s.success());
    drop(done);
    if !ok {
        let said = said.join().unwrap_or_default() + &errors.join().unwrap_or_default();
        return Err(format!("Blood: {}", said.trim().chars().take(1500).collect::<String>()));
    }
    fs::rename(src.join("plugin.wasm"), &out).map_err(text)?;
    Ok(out)
}

fn all(s: impl Read + Send + 'static) -> thread::JoinHandle<String> {
    thread::spawn(move || lines(s).take(200).collect::<Vec<_>>().join("\n"))
}
