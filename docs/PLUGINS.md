# Venclave CC plugins

Venclave plugins are local extensions for the Claude desktop app. They are distributed as part of Venclave, remain
local to your PC, and are not affiliated with or supported by Anthropic.

Send a pull request to Venclave on GitHub to share a plugin. To try your own, run `node src/developer.js on` in a checkout and restart Claude. Edit `plugins/` there. Run `node src/developer.js off` and restart to go back to released plugins.

Normal mode checks plugin files against the release list that comes with the host. This is a support rule, not a security boundary. Anyone who can change the host can change the check. Themes are JSON data in `%APPDATA%\Venclave\themes`. You can add your own.

Developer mode uses the checkout in `%APPDATA%\Venclave\developer.json` (`{"source":"C:/work/Venclave"}`). It skips checks and plugin updates. Only in the release pull request, run `node src/release-list.js` after committing all plugin changes. Include `src/tools/released.json`. The test reads the version from `installer/update.go`.

A plugin is a folder with one `index` file. The ending picks the language:

| File | Language | Runs |
|---|---|---|
| `index.js` | JavaScript | in Claude's local UI |
| `index.ts` | TypeScript (types are removed, not checked) | in Claude's local UI |
| `index.css` | CSS, for themes | in Claude's local UI |
| `index.lua` | Lua 5.4, included | separate local process |
| `index.py` | Python, the one on this PC | separate local process |
| `index.blood` | Blood, compiled when it changes | separate local process |
| `index.wasm` | WebAssembly from any compiler | separate local process |
| `index.exe` | any program: Rust, Go, C#, C++ | separate local process |

There is an example of each in `examples/`. Copy one into the checkout's `plugins/` to try it. Folders starting with `_` are not loaded.

In developer mode, saving a file reloads the plugin after about a second. A plugin with its own process can crash or hang without holding
up Claude; it is stopped and the reason appears on its card. Plugins are trusted local code: JavaScript, TypeScript,
Python and external programs run with your Windows user permissions, so only use ones you trust.

A plugin with its own process starts in `data\<Name>`, so a file it writes by name lands there. The plugin's own folder is
in the environment variable `VENCLAVE_DIR`. Files written into that folder count as edits and reload the plugin.

Unless its `uses` field omits `js`, a plugin can also update Claude's page context through Venclave's API.

## What a plugin can do

Every language has the same calls, from the module or table `venclave`:

| Call | What it does |
|---|---|
| `log(text)` | writes a line to `loader\plugins.log` |
| `css(text)` | the plugin's stylesheet on Claude's pages; a new call replaces it |
| `js(code)` | runs JavaScript in Claude's page; `return` gives a value back |
| `get(key)`, `set(key, value)` | values kept between starts, in `data\<Name>.json` |
| `setting(name)` | what you chose in the panel, see `plugin.json` below |
| `every(seconds, function)` | calls it again and again |
| `notify(text)` | a Windows notification |
| `notice({ type, title, text, buttons }, function)` | a note, question or problem in Claude's window, see [Notices](#notices) |
| `on("page", function)` | when Claude's page has loaded |
| `on("stop", function)` | right before the plugin stops (not in JavaScript: use `stop`) |

Styles and timers are taken out again when the plugin stops. In JavaScript the calls are in `ctx.venclave` and
return promises; everywhere else they simply return.

## plugin.json

Says what a plugin is, the same way for every language. All of it is optional. JavaScript and TypeScript can put the
same fields in their definition instead. A mistake in it is shown on the plugin's card.

```json
{
  "description": "Colours Claude's checkboxes.",
  "defaultEnabled": false,
  "uses": ["css"],
  "settings": {
    "color": { "type": "color", "label": "Colour", "default": "#d97757" },
    "size": { "type": "number", "label": "Text size", "default": 14, "min": 10, "max": 24 }
  }
}
```

**settings** get a form on the plugin's card. The plugin reads one with `setting("color")`, and starts again when you
change it. Your choices are kept in `data\<Name>.settings.json`.

| `type` | Value | Extra fields |
|---|---|---|
| `switch` | true or false | |
| `text` | text | |
| `number` | a number | `min`, `max`, `step` |
| `color` | text like `#d97757` | |
| `choice` | one of the options | `options`: a list of texts |

`uses` lists which of `css`, `js`, `notice` and `notify` calls the plugin may make through Venclave. For JavaScript, TypeScript,
Python and external programs this is a capability declaration, not a sandbox; those languages can access the PC
directly.

## Notices

A notice shows at the top right beside the chat. There are three types, for three purposes:

| `type` | For | Stays | `buttons` |
|---|---|---|---|
| `note` | something happened | 4 seconds and longer for longer text, not while the mouse or focus is on it | none |
| `question` | the person decides | until it is answered | 1 to 3, the last one is the main one |
| `problem` | something needs attention | until it is closed | none or 1 |

```js
await venclave.notice({ type: 'note', title: 'Backup done', text: '12 files in 3 seconds.' });
await venclave.notice({ type: 'question', title: 'Tidy up now?', buttons: ['Later', 'Tidy up'] }, answer => venclave.log(answer));
await venclave.notice({ type: 'problem', title: 'The disk is full', text: 'Nothing was saved.', buttons: ['Try again'] }, answer => {});
```

```python
venclave.notice({"type": "question", "title": "Tidy up now?", "buttons": ["Later", "Tidy up"]}, lambda answer: print(answer))
```

```lua
venclave.notice({ type = "question", title = "Tidy up now?", buttons = { "Later", "Tidy up" } }, function(answer) print(answer) end)
```

```rust
venclave.note("Backup done", "12 files in 3 seconds.")
venclave.question(1, "Tidy up now?", "", ["Later", "Tidy up"])         // Blood: `answer(1)` is called,
venclave.problem(2, "The disk is full", "Nothing was saved.", [])      // and venclave.event("button") is what was pressed
```

- The function gets the text of the button, or `closed`: also when the plugin stops first. The call itself doesn't wait for the answer.
  A note has no answer, so its function is never called.
- `title` has up to 80 characters, `text` 400, a button 30. Everything is shown as plain text, and a long one scrolls. A field it doesn't know is refused.
- The plugin's name is on every notice. Only Venclave's own say "Venclave" alone.
- Three show at once. The others wait, questions and problems before notes; those also take the place of a note, which waits then.
- The same one again counts up and gets no more time. It is still one notice with one answer, which goes to the latest function.
- **A plugin can have 5 at a time and call this 20 times a minute.** Past that the call fails and says so.
- They come back when the page is loaded anew, and move to the Claude window that is in front. They wait while the Venclave panel is open.
- `examples/HelloNotices` shows all three in Blood. `_core/Notices` has the parts: `shape.js` checks, `queue.js` decides what shows,
  `index.js` finds the window and `page.js` draws. Venclave's own parts call `show` in `queue.js`. `node tests/noticetest.js` tries it in Edge.

## JavaScript and TypeScript

```js
module.exports = {
  description: 'Shown on the card.',
  defaultEnabled: false,
  async start(ctx) { await ctx.venclave.css('body { accent-color: orange }'); },
  stop(ctx) {},
  status() { return {}; },
};
```

A plugin that runs but can't do all of its job sets `module.exports.warning` to a sentence, which is shown on its card.

`ctx` also has `electron`, `app`, `webContents`, `pluginDir`, `userDir`, `nodePath`, `root` and `log`.

## Blood

Export `start`, `page`, `timer` and `stop` as needed; `venclave.every(seconds, id)` calls `timer(id)`, and the answer to a
notice calls `answer(id)`. The compiler is
found on PATH or at `"blood"` in `config.json`. Without one, an `index.wasm` next to the source is used.

## WebAssembly and programs

`tools\languages\runners\wasm.js` describes the one function a WebAssembly plugin imports. A program reads and writes
one JSON message per line; `tools\languages\process.js` lists them, and `runners\python.py` is a short example.

## Adding a language

Add one file to `tools\languages\langs`. Adding a call for all languages: one entry in `tools\languages\calls.js`. Adding a kind of setting: one entry in `tools\languages\schema.js` and its control in the panel.
Everything a plugin does through `venclave` passes `Gate.call` in `gate.js`.

## Themes

The Themes tab sets Claude's mode, a colour theme for light and one for dark mode, contrast, chat width, fonts and sizes.

- A theme is one file: `{ "name", "light": {...}, "dark": {...} }`, each half with `back`, `side`, `card`, `text`, `dim`,
  `accent` and `glow` as colours like `#1f2430`. **Create theme** makes one in the tab, **Add theme** opens the folder for
  files (`%APPDATA%\Venclave\themes`). A file changed there shows at once.
- `_core/Themes/page.js` has no list of Claude's colours. It reads the page's own stylesheets and repeats every rule that
  gives a variable a colour, moved into the theme, so colours that an update adds are themed too. The few names it does
  look for are in `ROLES`, by their ending; if one is gone, its control is left out of the tab.

## Updates

`_core/Updates` looks on GitHub 5 seconds after Claude's start and then every 10 minutes, without a login and without a word about
you. Turn "Look for updates" off on its card or under Venclave in Claude's settings to stop that; **Check now** in the tab still works.

- A new plugin must be in a release before it can run. Removed plugins go to `updates\backup`.
- **A new release** is installed by itself in the first look after Claude's start, with a note afterwards. One found later waits for the
  next start, and so does one while a chat is answering or a second Claude runs. Each release is tried once: if that fails or is taken
  back, you are asked. With "Update automatically" off you are asked at each start. Update downloads and checks everything first. Restart Claude to use the new files.
- If the release list is missing or looks wrong, all plugins run without checks, even offline. Updates rebuilds the list from GitHub. Checks resume on restart.
- With a valid list, changed plugins stay off. Restore them in the Plugins tab. Replaced files go to `updates\backup`.
- `plugins.js` and `release.js` do the work, `rules.js` decides, `ask.js` asks through a notice, `shapes.js` checks what comes in, `lock.js` lets one Claude work at a time.
  `swap.js` puts files in place. While it does, and until the next start for Venclave's own part, `tools\plugin-host.js` is a small
  script that finishes the rest, or takes it back, at that start. `node tests/updatestest.js` cuts it off at every step.

## SettingsTab

`_core/SettingsTab` puts "Venclave" into Claude's own settings: version, updates and a button to the panel. The switches are those of the
Updates card. `page.js` copies one of Claude's rows; if an update changes those, the entry is not there and the log says so.
`node tests/settingstabtest.js` tries it in Edge.

## Inbox

Shows Claude's chats as an inbox, in the sidebar where Claude's own list is. The button next to "Chats" switches between both.

- **Pinned, Inbox, Working, Snoozed, Settled.** A chat that runs is under Working and comes back to the top of the inbox when
  it is done. Settle puts it away, snooze hides it until a time. A new question or a failure brings a snoozed chat back
  early, an answer doesn't. What nobody touched for a week is settled by itself.
- The order is T3's: Working by when the work began, Inbox by when a chat came back or was last at work, Snoozed by what
  comes back first. A chat that only writes on doesn't move.
- A chat can be dragged out of the list into a split, like in Claude's own list. Dropping it in the sidebar does nothing.
- The second line shows the current AI first, followed by earlier AIs: three logos at most, then a count.
  Inbox keeps only session IDs, model metadata and transcript offsets locally. It streams older transcripts in a worker.
- Settling isn't Claude's Archive: nothing in Claude changes. It is kept in `%APPDATA%\Venclave\data\Inbox.json`.
- `rules.js` has the rules, `page.js` reads the chats from what
  Claude gave its sidebar to draw. If an update changes that, Claude's own list shows again.

## SmoothSidebar

The sidebar slides open and shut, and the chat moves with its edge. It changes nothing about when Claude shows the sidebar:
`page.js` sees that it did and moves the same elements from the old place to the new one. Without motion for those who have
turned that off in Windows or Claude.

Search and New stand on top of Claude's sidebar, and settings, Venclave and the usage at the bottom. Claude's menu button, Back
and Forward are out of sight, and in Code mode also Plugins and More. In Home mode these rows stay, because they are the way to
the projects there. The switch on the plugin's card brings them back.

- Claude's own buttons are only moved or hidden with a style sheet. Only the two buttons at the bottom are added.
- Nothing is hidden while one of the two places is missing, so after an update of Claude its own sidebar shows again.

## PdfOnDemand

Claude starts its PDF add-on once per chat and once for itself, about 200 MB each, and never stops it. With this plugin all of
them share one, which starts with the first PDF and stops after five minutes without a question.

- `addon.js` points the add-on's `.mcp.json` files here, looks again every minute, and gives them back their own text when the
  plugin is turned off. `door.js` answers the chats on 127.0.0.1 and only with the key. `server.js` runs the PDF server.
- A chat has to be started after the plugin to use it. Chats that are open already keep their old copy until they end.
- The chats' folders are what the PDF server may read, as before, but of all chats that asked it something in the last five minutes together.
- If Venclave is removed without turning this off first, the add-on stays pointed here until Claude updates it.

## ChatSleep

Every chat that is awake runs a whole Claude Code: 110 to 180 MB of real RAM, about 300 reserved. Claude can put idle chats to
sleep, but in 20.3155 its timer is switched off (the value is 0), and it never does it on screen. With this plugin a chat sleeps
after 2 minutes (a setting, 1 to 15), on screen as well. The text stays, and the chat wakes up when you type or switch to it.
While you type, the chats on screen stay awake.

Whether a chat may sleep is still Claude's decision: not at work, with something in the background, with a time to wake up, or
with a question, a card or a side chat open. **A chat with Remote Control on never sleeps**, because the phone needs it running.
With `remoteControlAtStartup` on in `~/.claude/settings.json` that is every chat, so the plugin then saves nothing.

One that Claude gives an hour, like a scheduled chat under Remote Control, keeps it. The plugin finds Claude's class for this by
what it can do. If an update changes that, it says so in the log and changes nothing. `node tests/sleeptest.js` tries it on the
class and the setup of the app that is installed.

## Forget
Optional `context` tool: list local text since compaction, forget phrases or row IDs after the answer, or restore all. Venclave keeps originals for the screen; disabling it reveals the marks.

## ContextView

Claude's Context popup in a few plain rows: what is left before the chat is compacted, and what fills it. A press on a row shows
its biggest parts.

- Claude's own list is an old count, and everything since then is one row, "Added since update". This asks Claude Code for a
  fresh one each time the popup opens (about a second), and again while it is open and the chat goes on.
- `count.js` puts every token into exactly one row. What Claude Code can't name is "Not identified". The total is what the last
  answer really used; the parts are Claude Code's estimates.
- "Show Claude's list" brings the original back. It also stays when there is no fresh count, and for cloud chats.
- `node tests/contexttest.js` checks the sums on a real count and the rows in a popup built like Claude's.

## PhoneFiles

Always on. In a chat on a further Claude account the phone stays on the first one, and Claude Code can't upload a file there
with the chat's login: the server says 403. Only then the app's own upload is asked to do it. It signs itself in, so no login
passes through Venclave. Files from the phone come the other way round: the app's own connection fetches them into
`~/.claude/uploads`, and the message gets their paths. Every other refusal stays. `node tests/phonefilestest.js` tries it.

## Limits

The small ring by the message box is a blossom, and its petals are what is left of the AI this chat uses. A press opens the
limits of every AI on one cherry branch: petals that are used up fall, and a closed bud has no known limit.

- Claude's further accounts are never asked: a chat's engine tells them with its first answer and when they change, and the last ones are
  kept in `data/Limits.json`. So a new account shows its limits after its first answer. Claude's page for them allows only a few
  questions an hour.
- The other numbers come from Smart Router's code, once when the popup opens and every minute while it stays open.
- "Claude's view" opens the original popup. Without a chat, or when Claude changes the ring, the original stays.
- `tree.js` draws the branch with the petals of the panel. `node tests/limitstest.js <folder>` also saves pictures.

## ToThisPC

A button in the title bar of cloud chats, "Continue on this PC". You pick the project's folder, and the chat opens there with
the whole conversation. It is a copy: the cloud chat stays, and the two don't follow each other afterwards. The other way is
Claude's own "Continue in cloud" in the menu of a chat.

- The chat gets its own copy of the project, a Git worktree in `.claude/worktrees` of the folder you pick. Nothing in the folder
  itself changes, so it may have unsaved work or another chat in it. What isn't committed is not in the copy.
- If the cloud pushed a branch, the copy is on it. If not, only the conversation comes along, and you are told.
- When it fails, the copy is removed again, unless something was already written into it.
- `fetch.js` uses Claude Code's own `--teleport` with `/cost`, which is answered on this PC, so no model is used. Claude then
  opens the chat through its own link, `claude://resume?session=`.
- `page.js` finds the chat of each title bar in the page. If an update changes that, the button is just not there.
- `node tests/topctest.js` tries the button in Edge and the fetching with a stand-in.

## Door

Lets the command line ask the running Claude where its memory goes: `node plugins/Door/cli.js <command>`.

- `memory`: real RAM of the window, every chat and its helpers. `reserved` is only set aside, not used.
- `pages`: what Claude's window holds. `cleaned`: the same after a cleanup, so what is left is really in use.
- `processes`, `ping`.

It gives numbers only, never chat texts or addresses. The one thing it does is the cleanup of `cleaned`. It listens on a pipe of this PC and wants a key that is new
with every start (`data/Door.key.json`). `node tests/doortest.js` tests it over a real pipe.

## WindowClean

Claude's window holds on to memory it no longer needs (measured: 1137 MB, 686 after a cleanup). This asks for that cleanup when
the window has grown by 100 MB (a setting) and nobody has touched mouse or keyboard for 20 seconds, because it stops the window
for about 0.15 s. Every cleanup is in the log with the size before and after. `node tests/cleantest.js` tests it.

## ReloadChat

A button in the title bar of every chat on this PC. It starts the engine of that one chat anew with the same conversation, so new
plugins, agents and settings work without restarting the app. While the chat answers or runs something in the background it waits, and says so beside it;
a second press calls it off. The restart is Claude's own (`_core/Claude/App/chats.js`). `_core/Claude/Page/titlebar.js` puts any other button there.
`node tests/reloadtest.js` checks the waiting.

## Motion

`plugins/_core/motion.js` is for everything that moves in Claude's page, so it all moves alike. Put its text in front of your page
script, as Providers does, and use `Motion.enter`, `leave`, `change`, `glide`, `anchor` and `aim`; what each does is at the top of the file.
A move that is interrupted goes on from where it is, and nothing moves for those who turned that off.

## Plugins that stay on your PC

A plugin with `publish: false` beside its name (`"publish": false` in `plugin.json`) works as usual, but is in no commit, no push and
no installer, with `docs/<NAME>.md` and `tests/<name>test.js`. Run `node scripts/local.js` once in a clone, and after each change of that flag.

## Providers

**Talking to one of them alone.** A message that starts with `@qwen`, `@local`, `@codex` or `@deepseek` goes only to that model.
Claude gets neither it nor the answer, and the chat isn't named after it. Who is called is decided in one file,
`agents-plugin/called.json`, for the app (`untitled` in `app.js`) and for the chat (`hooks/agents.ts`). In doubt the message is
stopped. It works in chats that were started or reloaded with this plugin on.
`pings.js` puts the names under `@` in Claude's message box, moves Claude's chats from `@` to `#` and leaves the open windows of
other apps out. `pingpanel.js` draws that list. `slashmenu.js` moves and lights up Claude's own menu for `/`, puts
its settings for the chat two on a line, and hides the environment and the permission mode under the message box, which it shows.

**Who answers.** With "Show who answers" on in Themes each answer has a logo and a name. A message's id says who wrote it
(`msg_ven_<provider>_...`, made in `router.js`), and a file in `logos` is used for every model with its name in it.

Other models in Claude's own chats. The model menu shows the three you used most in the last 30 days and a row for each provider,
with a line for each family of models and its versions, newest first. A chat keeps its history, tools and permissions when you switch. Claude can also start one as an agent: say "let Codex review this".

- **The Providers tab** in the Venclave panel shows each one with its state, and switches, adds, changes and removes them.
  **Add provider** asks for the key of a known service (`services.js`, each address and format from the service's own docs), or for a name, an
  address and a key. The test only asks for the list of models. The format is seen in that list and asked only when there is none.
  - One file for each in `data\ProviderList` (`records.js` is the only one that reads or writes them), its key in `data\ProviderKeys`, a folder only
    you can open. A key never goes back to the page. With a new address it is deleted. Those that come with Venclave can be switched off, not removed.
  - Models get the provider's id in front (`groq:llama-3`), so two services can have the same one. With over 25 models only the first 10 are shown at first.
  - "Share of side jobs" is for SmartRouter: 0 is never.
- **A chat never falls back to Claude.** `_core\known.js` remembers every model that was ever ours in `data\ProviderModels.json`; anything else is Claude's.
  Removed, switched off or without its model, the provider's chats still go to `router.js`, which sends nothing and says what to do. The core
  plugin `ProviderGuard` always runs and does the same while this plugin starts, is off or was deleted. `_core/Claude/App/engines.js` handles engine starts and model changes for both. `node tests/goneprovidertest.js` tries all of it.
- **Adding a provider in code** is one file in `providers`. One that speaks Claude's format needs nothing else:

  ```js
  module.exports = { name: 'Example', url: 'https://api.example.com/v1/messages', key: 'EXAMPLE_API_KEY', models: { 'example-1': 'Example 1' }, main: 'example-1', small: 'example-1' };
  ```

  `shape: 'responses'` is for OpenAI's format, `'chat'` for its older one that most services speak, `headers()` for a login that isn't a key. `small` does the small jobs Claude Code
  gives to Haiku, `main` is what its agent runs on, and `versions` puts a tag behind a model's name. With `list`, the address of its
  list of models, it is asked for them. One with `list` and no key is a server on this PC (llama.cpp on 8088, Ollama): it is there while it runs. A new format is one file in `shapes` with `ask` and `answer`.
- **Agents.** Every chat gets one agent for each provider, `providers:codex` for example, with the model in `main`. It looks and
  is one like any agent of Claude's: its steps, tools and permissions are Claude Code's own, and you see it work. Only its requests
  to the model go elsewhere: `agents-plugin/hooks/agents.ts` sends them to the router, without Claude's login. That is the one
  place for it (`http.fetch`), and it goes by the name of the model.
  With `tools` in the provider's file its agent gets only those, and not your CLAUDE.md, MCP servers or skills: everything a chat
  has is sent along with each request. Codex has it, so put rules that matter in its task. Take `tools` out to give it all again.
- **Where that can't be**, a second Claude Code does the whole task, in the same folder and permission mode: for a model on this PC,
  for `@` messages, which Claude mustn't see, and should Claude Code ever stop to show its requests there. It can't ask you
  anything: what the mode doesn't allow is refused. It has Claude Code's tools and your own MCP servers, but not those the app adds.
- `claude.js` has Claude's own older models that still work but that the app doesn't show, each until the day Anthropic turns it off.
- Claude shows one long list instead of its menu with more than 25 models. Those beyond that come in when you pick them.
- `providers:local` is the agent for a model on this PC. It costs no tokens and takes the first model of the server that runs. It gets
  six basic tools and a short instruction instead of Claude Code's long ones, since a local model has little room.
- Keys typed in the tab come first. Then the file named in the settings is read, one `NAME=key` per line, and never written. Codex uses the login of the Codex app. A provider
  without either is not in the menu. What such a chat reads and writes goes to that provider and is billed there.
- `app.js` has the three places in Claude's app this touches. Switching between providers starts the chat's engine anew, with
  Claude's own function for that, so it waits until the chat is done. Chats with Claude don't go through the router.
- `router.js` answers on 127.0.0.1 and only with its key. The engine of such a chat never gets Claude's login.
- Remote Control works only in chats with Claude: Claude Code turns it off for any other address.
- `node tests/providertabtest.js` tries the tab in Edge, `node tests/chatformattest.js` the chat format with odd answers.
- `node tests/providertest.js` sends one chat through the installed Claude Code with stand-ins for DeepSeek, Codex and Claude.

With ChatSearch on, other-provider engines register `mcp__recall__recall`. The launcher binds its loopback token to the engine's transcript ID; ChatSearch checks that ID against the app's chat inventory before reading. `node tests/recalltooltest.js` checks scoping, exact output, paging, and disabled behavior.

Undo (off by default): `undo({back, apply, redo, files})` previews what this chat changed in files, also by commands and helpers; `apply:true` restores verified files, `redo:true` reverses the latest of five saved undos, `files` names some. For commands it keeps pictures of the project in a git store in its data folder, for two weeks. Ignored files, files over 2 MB and conversation are excluded.

### SmartRouter

Off by default. Enable alongside Providers, then open a new chat; Opus stays in charge.
`who_should_do_it` checks usage on demand and recommends a helper and task size. Shares are weights, not probabilities. Claude and Codex each get a sum of weighted factors, and the higher one goes first: what is left, what would be lost at the next reset, a limit used faster than it lasts (against it), your preference for that work, how its work went before, and its share. Each weight is a setting; 0 leaves the factor out.
A chat's helpers run on its own Claude account. So for a chat on a further account that account's limits count, as the Limits plugin keeps them.
Small work stays in the chat, because a handoff costs more than a few steps. Reviews always go to a helper, and small work does too once Claude's usage reaches the `orchestrate` setting.
Qwen is only suggested for large reads with spare GPU capacity; DeepSeek shows its wallet by currency and is suggested only with an available positive balance, fresh subscription limits, and a share above zero. A provider you added follows the same rules with the share from its page in the Providers tab, and is marked as paid.
Given a `folder` and up to five `names` a change touches, it counts the files that mention them (`git grep`, at most two seconds, while the limits are read) and treats the work as bigger when needed: over 1 file small, over 3 medium, over 15 large. The size never goes down. `failed` asks for a stronger AI after a try that went wrong.
At 80% Claude and 90% Codex usage, SmartRouter advises waiting, regardless of your settings.

The core Control plugin adds one `venclave` tool for listing plugins and themes, inspecting supported settings, switching plugins on or off, and choosing a theme for light mode, dark mode or both. It uses the same saved choices as the panel. Settings stay in the panel unless explicitly listed for chat or marked `public: true` in their definition; never mark sensitive settings public. Unrestricted text stays panel-only. Claude applies the calling chat’s permission mode; Control does not ask for a second confirmation. Core plugins cannot be changed by chat except for theme selection. Its `version` and `update` commands use Venclave’s updater; the tool never runs an installer or restarts Claude.

## Chat introduction

Introduce gives new chats the names of enabled features and their `tell.md` instructions (up to 1,200 characters, no title). A switch in a plugin's settings can have its own part in `tell.<setting>.md`. Disabled or failed features get only a short description. Later switch changes are noted on the next accepted message, without changing the original context.
