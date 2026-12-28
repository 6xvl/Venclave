//! The heart of the harness. One thread owns every chat and does one thing after the other from one queue: what the
//! user wants, what engines say, what plugins answered, what has become late. So nothing can come in between, and what
//! goes out is in the order it happened. Nobody waits for that thread, and it waits for nobody: anything slow happens
//! elsewhere and comes back through the queue, with the number of the run or turn it belongs to.
mod files;
mod owner;

use crate::{
    base::{picture, store},
    engines::{self, Engine, Event, Prompt},
    plugins::Plugins,
    schema::{Command, Config, News},
};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        mpsc::{Sender, channel},
    },
    thread,
    time::Duration,
};

pub type Out = Arc<dyn Fn(News) + Send + Sync>;

pub struct Setup {
    pub home: PathBuf,
    /// The plugins that come with the harness.
    pub bundled: PathBuf,
    pub out: Out,
    /// Instead of those in config.json.
    pub engines: Option<Vec<Arc<dyn Engine>>>,
    /// An engine that isn't used for this long is closed. The chat continues from its session.
    pub idle: Duration,
}

impl Setup {
    pub fn new(home: &Path, bundled: PathBuf, out: Out) -> Setup {
        Setup { home: home.into(), bundled, out, engines: None, idle: Duration::from_secs(5 * 60) }
    }
}

/// Everything that can happen to the chats.
enum Do {
    Command(Command),
    /// The plugins have seen a message.
    Heard {
        chat: String,
        turn: u64,
        sent: String,
        prompt: Result<Prompt, String>,
    },
    Engine {
        chat: String,
        run: u64,
        event: Event,
    },
    Late {
        chat: String,
        turn: u64,
        what: Late,
    },
    /// An engine has other models than before.
    Engines,
    /// It may be time for a snoozed chat.
    Wake,
    /// The plugins offer other tools than before.
    Tools,
    Close(Sender<()>),
}

#[derive(Clone, Copy)]
enum Late {
    /// It did not stop when asked to.
    Stop,
    /// Nobody wrote for a while.
    Idle,
}

impl Do {
    /// Whose fault it is if this goes wrong.
    fn chat(&self) -> Option<&str> {
        match self {
            Do::Heard { chat, .. } | Do::Engine { chat, .. } | Do::Late { chat, .. } => Some(chat),
            Do::Command(Command::Send { chat, .. }) => chat.as_deref(),
            Do::Command(Command::Change(c, _) | Command::Put(c, _) | Command::Stop(c) | Command::Answer { chat: c, .. }) => Some(c),
            _ => None,
        }
    }
}

pub struct Core {
    home: PathBuf,
    queue: Sender<Do>,
}

impl Core {
    pub fn open(setup: Setup) -> Result<Core, String> {
        let (queue, todo) = channel();
        let home = setup.home.clone();
        let config: Config = store::read_json(&home.join("config.json")).map_err(|e| e.to_string())?;
        let engines = setup.engines.unwrap_or_else(|| engines::all(&home, &config));
        let (files, chats) = files::Files::open(&home).map_err(|e| e.to_string())?;
        let tools = queue.clone();
        let changed = move || {
            let _ = tools.send(Do::Tools);
        };
        let plugins = Plugins::open(&home, setup.bundled, setup.out.clone(), changed)?;
        store::damaged(&home).into_iter().for_each(|text| (setup.out)(News::Toast(text)));
        let owner = owner::Owner::new(files, chats, engines, plugins, setup.out, queue.clone(), setup.idle);
        thread::Builder::new().name("chats".into()).spawn(move || owner.work(todo)).map_err(|e| e.to_string())?;
        Ok(Core { home, queue })
    }

    /// The only way to change anything. What comes of it arrives as `News`.
    pub fn tell(&self, c: Command) {
        let _ = self.queue.send(Do::Command(c));
    }

    /// Whether a chat works in an empty folder of its own.
    pub fn is_scratch(&self, dir: &Path) -> bool {
        dir.starts_with(files::scratch(&self.home))
    }

    /// Keeps a pasted picture, so that it can be shown and sent like a file. It is there at once, as it came; packing a
    /// large one takes too long for the window to wait, so that is done after.
    pub fn keep(&self, bytes: &[u8]) -> Result<PathBuf, String> {
        let file = |t: u64| self.home.join("pasted").join(format!("{t:x}.png"));
        let file = (store::now()..).map(file).find(|f| !f.exists()).ok_or("no name is free")?;
        store::write_changed(&file, bytes).map_err(|e| e.to_string())?;
        let (bytes, to) = (bytes.to_vec(), file.clone());
        std::thread::spawn(move || {
            let Ok(Some(packed)) = picture::as_png(&bytes) else { return };
            // Beside it and then in its place: somebody may be reading it.
            let beside = to.with_extension("new");
            let done = std::fs::write(&beside, packed).and_then(|()| std::fs::rename(&beside, &to));
            if let Err(e) = done {
                store::log(&format!("{} stays as it is: {e}", to.display()));
                let _ = std::fs::remove_file(&beside);
            }
        });
        Ok(file)
    }

    /// Ends the engines and the plugins.
    pub fn close(&self) {
        let (done, wait) = channel();
        if self.queue.send(Do::Close(done)).is_ok() {
            let _ = wait.recv_timeout(Duration::from_secs(5));
        }
    }
}
