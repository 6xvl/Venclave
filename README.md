<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/header-dark.webp">
    <img src="assets/header-light.webp" width="900" alt="Venclave CC. Make Claude yours. The logo between cherry branches, with falling petals.">
  </picture>
</p>

<p align="center">
  <b>Venclave CC</b>: plugins, themes and other AIs inside the Claude desktop app for Windows.<br>
  Free and open source.
</p>

<p align="center">
  <a href="https://github.com/6xvl/Venclave/releases/latest"><b>Download</b></a> &nbsp;·&nbsp;
  <a href="docs/PLUGINS.md">Write a plugin</a> &nbsp;·&nbsp;
  <a href="https://github.com/6xvl/Venclave/issues">Report a problem</a>
</p>

<p align="center">
  <img src="assets/panel.webp" width="900" alt="The Venclave panel leans out of the blossoms: a list of plugins with a switch for each">
</p>

<h3 align="center">Switch on what you like.<br>Leave the rest.</h3>

<br>

<img src="assets/undo.webp" width="440" align="right" alt="A chat. You: Hmm, that broke the login. Take it back. Undo: 2 files go back to how they were. Claude: Done.">

### Say it. It's undone.

Claude changed files and it went wrong? Tell it to take that back. You see what changes before it happens.

<br clear="both">

<img src="assets/other-ais.webp" width="460" align="left" alt="The list of other AIs: Codex, DeepSeek, a local Qwen, Ollama, Groq and your own server, each with a switch">

### Every AI at one table.

Codex, DeepSeek, Gemini, Groq, or a model on your own PC. Chat with them in Claude, or let Claude ask them for help.

<br clear="both">

<img src="assets/inbox.webp" width="440" align="right" alt="Three chats: one waits for your answer, one is snoozed until tomorrow, one is settled">

### Know who's waiting.

Chats that need you come first. Snooze what can wait. Settle what is done.

<br clear="both">

<h3 align="center">Your color. Your tree.</h3>

<p align="center">Pick a theme, and the blossoms change with it. Or mix your own.</p>

<p align="center">
  <img src="assets/looks.webp" width="900" alt="The panel in five themes side by side: Neon, Royal, Iris, Halo and Blaze">
</p>

<br>

<p align="center">
  <img src="assets/private.webp" width="620" alt="A small round spirit peeks out of a bush of blossoms">
</p>

<h3 align="center">Shy by nature.</h3>

<p align="center">Claude's telemetry is off from the start.<br>Venclave has no account and no servers of its own.</p>

<br>

## Install

1. Get **VenclaveInstaller.exe** from the [latest release](https://github.com/6xvl/Venclave/releases/latest).
2. Open it, say yes to Windows, and press **Install**. Claude closes and comes back.
3. Click **Venclave** in Claude's sidebar.

**Rather have Claude do it?** Paste this into a chat:

> Read https://github.com/6xvl/Venclave/blob/main/AGENTS.md and install Venclave for me, or update it if I have it.

Venclave updates itself when Claude starts.

You need Windows, Claude from the Microsoft Store and [Node.js](https://nodejs.org) 22 or newer.

**Changed your mind?** Open the installer again and press **Uninstall**. Claude goes back to how it was, and your plugins stay in their folder.

**Claude got an update and Venclave is gone?** Open the installer again and press **Install**.

## Let your AI help

Give any AI this link and say what you want:

> Read https://github.com/6xvl/Venclave/blob/main/AGENTS.md and help me add Groq to Venclave.

[AGENTS.md](AGENTS.md) tells it how to install, update, set up and fix Venclave with you.

## Make your own plugin

Send a pull request to Venclave on GitHub to share a plugin. To try your own, run `node src/developer.js on` in a checkout and restart Claude. Edit `plugins/` there. Run `node src/developer.js off` and restart to go back to released plugins.

One folder, one file. This is a whole plugin:

```lua
venclave.css("body { accent-color: orange }")
venclave.on("page", function() print("Claude is open") end)
```

In developer mode, save it and it runs, without restarting Claude. You can write in JavaScript, TypeScript, Lua, Python, Blood, CSS or WebAssembly. [Start here](docs/PLUGINS.md), or copy one of the [examples](examples).

## Good to know

- Plugins run with your Windows permissions. **Only install ones you trust.**
- Other AIs can cost money at their own service, and they see what you send them.
- Venclave is made by its community. It is not affiliated with, endorsed by or sponsored by Anthropic, and an update of Claude can break it. Claude is a trademark of Anthropic. You use Venclave at your own risk.

<br>

<h3 align="center">A tree that grows with you.</h3>

<p align="center">
  <a href="https://github.com/6xvl/Venclave/stargazers"><img src="assets/tree.svg" width="900" alt="Our tree on GitHub: stars are blossoms, forks are twigs, watchers are fireflies, and the people who build it are lanterns"></a>
</p>

<p align="center">
  <a href="https://www.star-history.com/?repos=6xvl%2FVenclave&type=date">Star history</a> &nbsp;·&nbsp; <a href="LICENSE">GPL-3.0</a>
</p>
