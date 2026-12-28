# Venclave, the harness

A desktop app for coding agents, in Rust with GPUI, the same GPUI as Discord's desktop app. It runs Claude Code with
your own subscription, Codex with your ChatGPT sign-in, DeepSeek with an API key, or a model on this PC (Ollama,
llama.cpp, LM Studio). Plugins can be written in Lua, JavaScript, TypeScript, Python, Blood, WebAssembly or as a program.

## How it fits together

| Folder | What it does |
|---|---|
| `src/schema` | Every shape, described once: chats, settings of plugins, what the window asks for and is told |
| `src/chats` | The chats. One thread owns them all and does one thing after the other |
| `src/engines` | What a chat runs on. A new one is an `Engine` and a `Run`, added to `all` |
| `src/plugins` | Starts, asks, replaces and ends plugins; `run` has one file per way of running them |
| `src/ui` | The window. `motion` has every animation, `look` the colours and fonts (one accent colour, the rest is gray), `start` the first page, `parts` the shared pieces |
| `fonts` | The fonts in the program, with their licences. `headline.py` makes the one for big words |
| `src/base` | Files and programs |

The window sends a `Command` and gets `News`; there is no other way in or out. Neither ever waits for the other.

## When something breaks

| What | What happens |
|---|---|
| The engine crashes | The chat says so. The next message goes on in the same conversation |
| The engine hangs | Stop ends it after 5 seconds |
| A plugin crashes or hangs | It is started again. After 3 times in a minute it stays off and says so |
| A plugin that watches steps is down | Steps wait for it, and are stopped if it doesn't come back |
| A mistake in the harness itself | One chat loses its turn, the others go on |
| The window crashes | The app starts again |
| A file is damaged | It is set aside as `.damaged`, a half-written line is left out |

## What a chat can run on

| What | What it needs |
|---|---|
| Claude | Claude Code, signed in: `claude auth login` |
| Codex | Codex or the ChatGPT app, signed in: `codex login` |
| DeepSeek | An API key as `DEEPSEEK_API_KEY`, in the environment or in the file `keys` names. It is paid by use |
| This PC | Ollama or another server that is running |

`config.json` in `%APPDATA%\Venclave\harness` is optional: `claude` and `codex` (paths of the programs), `keys` (a file with
lines `NAME=key`), and `remote` and `local`, lists of servers that speak Anthropic's `/v1/messages`:
`{ "id", "name", "url", "key": "NAME_OF_KEY", "models": [{ "id", "name" }] }`.

Claude and Codex each keep their own memory of a chat, so changing between them starts it anew. In Codex, plugins see
every command and change of a file that Codex asks about. It doesn't ask for commands it knows only read, for
those that rules in `~/.codex/rules` allow, nor for all tools of the user's own servers. A plugin can stop a step there, but not change it, and what it says after one is not
passed on. New tools are there from the next chat on.

## A plugin

A folder in `%APPDATA%\Venclave\harness\plugins` with an `index.lua`, `.js`, `.ts`, `.py`, `.blood`, `.wasm` or `.exe`:

```lua
venclave.on("before", function(step)
  if step.name == "Bash" and step.input.command:find("shutdown") then return "not on this PC" end
end)
venclave.tool("add", "Adds two numbers", { a = "number", b = "number" }, function(i) return i.a + i.b end)
```

`plugin.json` is optional: `description`, `defaultEnabled`, `uses` (what it may do: message, before, after, tool, theme,
notify) and `settings` (switch, text, color, number, choice). It starts again whenever you save.

## Build and test

```
cargo test                          # needs Claude Code and Node installed; nothing goes to Anthropic or OpenAI
cargo test -- --include-ignored     # also compiles a Blood plugin and sends the real Codex one short message
cargo build --release
```
