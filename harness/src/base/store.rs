//! Files the harness keeps, all in %APPDATA%\Venclave\harness.
use parking_lot::Mutex;
use serde::{Serialize, de::DeserializeOwned};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub fn home() -> PathBuf {
    std::env::var_os("VENCLAVE_HARNESS_DIR").map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(std::env::var_os("APPDATA").unwrap_or_default()).join("Venclave").join("harness")
    })
}

/// What was set aside in a folder since the last time this was asked.
pub fn damaged(home: &Path) -> Vec<String> {
    DAMAGED.lock().extract_if(.., |(file, _)| file.starts_with(home)).map(|d| d.1).collect()
}
static DAMAGED: Mutex<Vec<(PathBuf, String)>> = Mutex::new(vec![]);

/// A file that can't be read as JSON is set aside, not written over.
pub fn read_json<T: DeserializeOwned + Default>(file: &Path) -> io::Result<T> {
    let text = match fs::read_to_string(file) {
        Ok(t) => t,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(T::default()),
        Err(e) => return Err(e),
    };
    match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
        Ok(v) => Ok(v),
        Err(e) => {
            let mut aside = file.as_os_str().to_owned();
            aside.push(".damaged");
            fs::rename(file, &aside)?;
            let text =
                format!("{} was damaged. It was set aside as .damaged, and what was in it is not used", file.display());
            log(&format!("{text}: {e}"));
            DAMAGED.lock().push((file.into(), text));
            Ok(T::default())
        }
    }
}

pub fn write_json<T: Serialize>(file: &Path, value: &T) -> io::Result<()> {
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = file.with_extension("tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    let mut tries = 0;
    // A virus scanner can hold a file for a moment.
    while let Err(e) = fs::rename(&tmp, file) {
        tries += 1;
        if tries == 5 {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
        std::thread::sleep(std::time::Duration::from_millis(30));
    }
    Ok(())
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// A line in log.txt. Past 5 MB it starts over and the old one stays as log.old.txt.
pub fn log(line: &str) {
    static LOCK: Mutex<()> = Mutex::new(());
    let _one = LOCK.lock();
    let file = home().join("log.txt");
    if fs::metadata(&file).is_ok_and(|m| m.len() > 5 << 20) {
        let _ = fs::rename(&file, home().join("log.old.txt"));
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = io::Write::write_all(&mut f, format!("{} {line}\n", now()).as_bytes());
    }
}

/// Writes a file only when it differs.
pub fn write_changed(file: &Path, body: &[u8]) -> io::Result<()> {
    if fs::read(file).is_ok_and(|now| now == body) {
        return Ok(());
    }
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(file, body)
}
