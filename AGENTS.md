# For AI helpers

You are helping someone use Venclave, a plugin manager for the Claude desktop app on Windows, or work on its code. Use simple words. Do one step at a time and check it.

## Rules

- **Never ask for an API key in the chat, and never write one to a file.** The person pastes it into Venclave.
- Ask before you close Claude, install, uninstall or delete anything. Closing Claude stops work in open chats.
- Get the installer only from https://github.com/6xvl/Venclave/releases/latest.
- Use developer mode only with a checkout you trust. Plugins run with the person's Windows permissions, and `uses` is a label, not a wall.

## Find out what is there

```powershell
foreach ($f in 'config.json','updates\state.json') { $p = "$env:APPDATA\Venclave\$f"; if (Test-Path $p) { (Get-Content $p -Raw | ConvertFrom-Json).version } }
```

Nothing: Venclave isn't installed, go to **Install**. Else the higher number is the installed version. Compare it with the [latest release](https://github.com/6xvl/Venclave/releases/latest).

## Update

- **0.1.7 or newer:** Venclave updates itself when Claude starts. Ask the person to close Claude completely and open it again. That is all: no download, no installer, no copying of files. With **Update automatically** off, Venclave asks them at the start instead.
- **0.1.6 or older, or the restart changed nothing:** do **Install** below. It keeps plugins and settings.

## Install

"Install Venclave for me" means these steps:

1. Check: Windows, Claude from the Microsoft Store, and `node --version` 22 or newer. Without Node.js: `winget install OpenJS.NodeJS.LTS`, after the person said yes.
2. Download the installer:

   ```powershell
   Invoke-WebRequest https://github.com/6xvl/Venclave/releases/latest/download/VenclaveInstaller.exe -OutFile "$HOME\Downloads\VenclaveInstaller.exe"
   ```

3. Tell the person that Claude will close, that chats which are working stop, and what to press. Wait for their yes.
4. Open it for them. Use `explorer.exe`, as here:

   ```powershell
   explorer.exe "$HOME\Downloads\VenclaveInstaller.exe"
   ```

5. The person approves the Windows prompt and presses **Install**. It closes Claude, installs and opens Claude again. If Claude stays closed, they open it.
6. **Venclave** is then in Claude's sidebar.

Don't start the installer directly or with `--install` from a chat in the Claude app. It would close the chat that runs it, and Windows can give programs started by the app their own copy of `%APPDATA%`, where Claude doesn't look.

On an account without administrator rights: open the installer with a double-click and type an administrator's password when Windows asks. Not with **Run as administrator**, which sets it up for the other account.

After an update of Claude, run the installer again. **Uninstall** in it restores Claude and leaves the plugins folder.

## Where things are on the PC

Everything is in `%APPDATA%\Venclave`:

| Path | What |
|---|---|
| `plugins\` | released plugins only |
| `plugins.json` | which plugins are on |
| `data\` | what plugins remember; can be private, so don't paste it into a chat |
| `loader\plugins.log` | what started, stopped or failed. Read this first when something is wrong |

## Add another AI

The person can do it alone: Venclave, **Providers**, **Add provider**, pick a service, paste the key. To prepare it for them:

1. Write `%APPDATA%\Venclave\data\ProviderList\<id>.json` if it isn't there yet. Ids: `openai`, `openrouter`, `gemini`, `grok`, `groq`, `mistral`. The file is `{ "service": "groq" }` with that id. For another service choose an id of small letters and write `{ "name": "My server", "url": "https://example.com/v1" }`.
2. Tell the person to open the new row under **Providers**, paste the key there and switch it on. The test is free. Using the service costs money there.

To use it as a helper in a new chat: "let Groq review this", or start a message with `@groq` to ask only that one. Its **Main model** in the Providers tab answers. With SmartRouter on, Claude can pick it by itself once **Share of side jobs** is above 0.

## MomusLite

An optional skill for code changes: find the cause, change little, check once, review where it could hurt. Switch it on in Venclave and open a new chat. The text is in `plugins/MomusLite/addon/skills/momus-lite/SKILL.md`.

## Write a plugin

Send a pull request to Venclave on GitHub to share a plugin. To try your own, run `node src/developer.js on` in a checkout and restart Claude. Edit `plugins/` there. Run `node src/developer.js off` and restart to go back to released plugins. [docs/PLUGINS.md](docs/PLUGINS.md) has every call, [examples](examples) has the same plugin in several languages.

## Work on Venclave itself

| Folder | What is in it |
|---|---|
| `plugins/` | the plugins that come with Venclave. The ones in `_core` are always on |
| `src/tools/plugin-host.js` | runs inside Claude: finds, starts, stops and reloads plugins |
| `src/tools/languages/` | one file per language, and `gate.js`, which everything a plugin does goes through |
| `launcher/`, `src/hook/`, `src/door.js` | how Venclave gets into Claude's window; the installer packs them |
| `src/tools/t.js` | a tool for local testing of the Claude window |
| `installer/` | the installer's window and the moving logo |
| `harness/` | a separate app for coding agents, in the making. See `harness/README.md` |
| `docs/`, `examples/`, `tests/`, `scripts/` | guides, sample plugins, checks, and the commands below |

`src/` is copied to `%APPDATA%\Venclave` exactly as it is here.

```powershell
powershell -File scripts\copy.ps1     # copy your changes into the Venclave you use
powershell -File scripts\build.ps1    # build installer\VenclaveInstaller.exe (needs Go and w64devkit)
node tests\langtest.js                # try every language, crash, hang and reload, without Claude
node assets\tree.mjs                  # draw the tree in the README again (GitHub does it once a day)
```

One pull request per topic. Say what was wrong, what changed and how you checked it.
