<img src="assets/venclave.png" width="72" align="right" alt="">

# Venclave

Venclave is an open-source plugin framework for the Claude desktop app on Windows, inspired by Vencord for Discord. It adds a curated set of optional plugins and themes to your local app.

## Disclaimer

Venclave is a community project. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude is a trademark of Anthropic. Use Venclave at your own risk.

![The installer](assets/reactions-preview.gif)

- Plugins in JavaScript, TypeScript, Lua, Python, Blood, CSS, WebAssembly, or any program
- A panel in Claude's sidebar to switch them on and off
- Saving a plugin reloads it, without restarting Claude
- A plugin in its own process can crash or hang without taking Claude with it
- Starts from Claude's own `app.asar` by default, like Vencord

## Install

Venclave requires Windows, Claude from the Microsoft Store and [Node.js](https://nodejs.org) 22 or newer. Run
`VenclaveInstaller.exe`, approve the administrator prompt and choose Install. The installer closes Claude, installs
Venclave and opens Claude again; if it stays closed, open it yourself. Venclave uses Claude's local app resources; it
does not install a background service or scheduled task.

Claude updates may restore Claude's own files. Open the installer again to reapply Venclave; it detects that state and
starts repair automatically. The local entry point falls back to `_app.asar` if extracted files are incomplete. If
repair fails, the installer reports that Venclave needs repair. Uninstall restores Claude's files
and removes Venclave; your plugins stay.

## How it works

Venclave is a community plugin manager for the Claude desktop app, in the same spirit as [Vencord](https://github.com/Vendicated/Vencord)
for Discord: it changes only your own local copy of the app, on your own machine, to load plugins. It installs no
background service and adds no scheduled task. The installer uses a small local entry point that starts the plugin
host, keeps Claude's original `app.asar` as `_app.asar`, and updates the local integrity record in `Claude.exe` so that
entry point is recognized. Uninstall restores Claude's original files and the integrity record. On startup the installer checks
this repository's Releases for a newer installer and downloads and runs it if one exists. That update check is the
installer's only network request; it sends no account, usage or telemetry data. Venclave does not change a paid
feature, a licence or a server-side entitlement; it runs on your own subscription and your own files. This project is
not affiliated with Anthropic, Claude, or Claude Code.


## Write a plugin

Make a folder in `%APPDATA%\Venclave\plugins` with one `index` file. This is a whole plugin, `index.lua`:

```lua
venclave.css("body { accent-color: orange }")
venclave.on("page", function() print("Claude is open") end)
```

Open Venclave in Claude's sidebar and switch it on. [docs/PLUGINS.md](docs/PLUGINS.md) has every call, and
[examples](examples) has the same plugin in six languages.

## Where things are

| Folder | What is in it |
|---|---|
| `plugins/` | the plugins that come with Venclave, one folder each. `_core` ones are always on |
| `examples/` | a small plugin to copy, per language |
| `src/tools/plugin-host.js` | runs inside Claude: finds, starts, stops and reloads plugins |
| `src/tools/languages/` | one file per language, and `gate.js`, which everything a plugin does goes through |
| `launcher/`, `src/hook/`, `src/door.js`, `src/tools/t.js` | developer tools for local testing of the Claude window; the installer does not use them |
| `installer/` | the installer's window and the moving logo |
| `docs/` | how to write plugins, and plans |
| `tests/`, `scripts/` | checks, and the two commands below |

`src/` is copied to `%APPDATA%\Venclave` exactly as it is here.

## Work on it

```powershell
powershell -File scripts\copy.ps1     # copy your changes into the Venclave you use
powershell -File scripts\build.ps1    # build installer\VenclaveInstaller.exe (needs Go and w64devkit)
node tests\langtest.js                # try every language, crash, hang and reload, without Claude
cd harness; cargo test                # the harness (Rust), see harness\README.md
```

## Plugin safety

Only install plugins you trust. Venclave plugins run locally in Claude with your Windows user permissions. For
JavaScript, TypeScript, Python and external programs, the `uses` field is a capability label, not a security
boundary; review the plugin source before installing. Venclave is not made or supported by Anthropic, and Claude updates may
break it.

## License

Venclave is free software, licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE). The source is
open in this repository.
