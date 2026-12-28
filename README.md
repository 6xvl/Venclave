<img src="assets/venclave.png" width="72" align="right" alt="">

# Venclave

Venclave is an open-source community plugin manager for the Claude desktop app on Windows. It adds a curated set of optional plugins and themes to your local app.

## Disclaimer

Venclave is a community project. It is not affiliated with, endorsed by, or sponsored by Anthropic. Claude is a trademark of Anthropic. Use Venclave at your own risk.

![The installer](assets/reactions-preview.gif)

- Plugins in JavaScript, TypeScript, Lua, Python, Blood, CSS, WebAssembly, or any program
- A panel in Claude's sidebar to switch them on and off
- Saving a plugin reloads it, without restarting Claude
- A plugin in its own process can crash or hang without taking Claude with it
- Privacy friendly: built-in NoTrace turns off Claude telemetry out of the box and blocks privacy-sensitive requests

**Coming soon: a standalone harness.** A desktop app of its own for coding agents. It runs Claude Code, Codex, DeepSeek
or a model on your PC, and has its own plugins.

## Install

Venclave requires Windows, Claude from the Microsoft Store and [Node.js](https://nodejs.org) 22 or newer. Run
`VenclaveInstaller.exe`, approve the administrator prompt and choose Install. The installer closes Claude, installs
Venclave and opens Claude again; if it stays closed, open it yourself. Venclave does not install a background service
or scheduled task.

On an account without administrator rights, open the installer with a double-click and type an administrator's password when
Windows asks. Don't use **Run as administrator** there: setup would then run for the other account.

If Claude updates, open the installer again to reapply Venclave. Uninstall restores Claude and removes Venclave; your
plugins stay. This project is not affiliated with Anthropic, Claude, or Claude Code.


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

## Star History

<a href="https://www.star-history.com/?repos=6xvl%2FVenclave&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=6xvl/venclave&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=6xvl/venclave&type=date&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=6xvl/venclave&type=date&legend=top-left" />
 </picture>
</a>
