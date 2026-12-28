#![windows_subsystem = "windows"]
//! Venclave's harness as a desktop app: opens the core and its window.
mod ui;

use futures::channel::mpsc::unbounded;
use gpui::{App, AppContext, Bounds, TitlebarOptions, WindowBounds, WindowOptions, px, size};
use gpui_component::{Root, TitleBar};
use harness::{
    base::store,
    chats::{Core, Setup},
};
use std::{
    fs::{self, File},
    os::windows::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const TITLE: &str = "Venclave";
/// Given by a Venclave that broke to the one it starts in its place.
const AGAIN: &str = "--again";
/// Breaking sooner than this after the start, it isn't started again: it would only break again.
const SETTLED: Duration = Duration::from_secs(20);

fn main() {
    let started = Instant::now();
    let window = thread::current().id();
    std::panic::set_hook(Box::new(move |p| {
        store::log(&format!("PANIC {p}"));
        // Elsewhere a mistake is caught and mended. In the window it can't be, so the whole starts anew.
        if thread::current().id() == window {
            if started.elapsed() > SETTLED {
                let _ = std::env::current_exe().and_then(|me| Command::new(me).arg(AGAIN).spawn());
            }
            std::process::exit(1);
        }
    }));
    if let Err(e) = run() {
        store::log(&e);
        unsafe { MessageBoxW(std::ptr::null_mut(), wide(&e).as_ptr(), wide(TITLE).as_ptr(), MB_ICONERROR) };
    }
}

fn run() -> Result<(), String> {
    let home = store::home();
    fs::create_dir_all(&home).map_err(|e| format!("{}: {e}", home.display()))?;
    let Some(_only) = only_one(&home) else {
        show_other();
        return Ok(());
    };
    let (to_window, news) = unbounded();
    let out = Arc::new(move |n| {
        let _ = to_window.unbounded_send(n);
    });
    let core = Arc::new(Core::open(Setup::new(&home, bundled(&home).map_err(|e| e.to_string())?, out))?);

    let ending = core.clone();
    gpui_platform::application().with_assets(gpui_kit_assets::AllAssets).run(move |cx: &mut App| {
        gpui_component::init(cx);
        if let Err(e) = ui::load_fonts(cx) {
            store::log(&format!("the fonts could not be loaded: {e}"));
        }
        cx.set_reduce_motion(!animations_wanted());
        cx.on_window_closed(|cx, _| cx.quit()).detach();
        let bounds = Bounds::centered(None, size(px(1200.), px(760.)), cx);
        // Only looked at by a script: it must not take the keyboard from whoever is typing.
        let posing = cfg!(debug_assertions) && std::env::var_os("VENCLAVE_SHOW").is_some();
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            focus: !posing,
            window_min_size: Some(size(px(720.), px(420.))),
            titlebar: Some(TitlebarOptions { title: Some(TITLE.into()), ..TitleBar::title_bar_options() }),
            ..Default::default()
        };
        let opened = cx.open_window(options, |window, cx| {
            let shell = cx.new(|cx| ui::Shell::new(core, news, window, cx));
            cx.new(|cx| Root::new(shell, window, cx))
        });
        if let Err(e) = opened {
            store::log(&format!("the window did not open: {e}"));
            cx.quit();
        }
        if !posing {
            cx.activate(true);
        }
    });
    ending.close();
    Ok(())
}

/// Two of them would write over each other's files. Held until the program ends, however it ends.
fn only_one(home: &Path) -> Option<File> {
    let lock = || fs::OpenOptions::new().write(true).create(true).truncate(false).share_mode(0).open(home.join("lock"));
    let tries = if std::env::args().any(|a| a == AGAIN) { 50 } else { 1 };
    (0..tries).find_map(|i| {
        if i > 0 {
            thread::sleep(Duration::from_millis(100));
        }
        lock().ok()
    })
}

fn show_other() {
    unsafe {
        let w = FindWindowW(std::ptr::null(), wide(TITLE).as_ptr());
        if !w.is_null() {
            if IsIconic(w) != 0 {
                ShowWindow(w, SW_RESTORE);
            }
            SetForegroundWindow(w);
        }
    }
}

/// Windows' own setting "Animation effects".
fn animations_wanted() -> bool {
    let mut on = 1i32;
    unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&raw mut on).cast(), 0) };
    on != 0
}

/// The plugins that come with it, written out so that they are files like all others.
fn bundled(home: &Path) -> std::io::Result<PathBuf> {
    macro_rules! files { ($($f:literal)*) => { [$(($f, include_str!(concat!("../plugins/", $f)))),*] } }
    let dir = home.join("bundled");
    let files = files!("SafeSteps/index.lua" "SafeSteps/plugin.json" "Dice/index.py" "Dice/plugin.json");
    files.iter().try_for_each(|(name, body)| store::write_changed(&dir.join(name), body.as_bytes()))?;
    Ok(dir)
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}
