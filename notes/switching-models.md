# Switching models without rereading or losing the chat

Plan, 2026-12-28. The first trials are done, nothing is built yet.

## Goal

1. Coming back to Claude doesn't make it read everything again at full price.
2. A 200k model never gets 1M tokens.
3. Nothing is lost.
4. A small model never shrinks the chat for the big one.

## Why it goes wrong today

There is one history, and every model gets the same one. So the smallest model decides: when its room is full, Claude Code sums up the history itself, and Claude comes back to that summary.

Root: what is stored and what a model is shown are the same thing. The plan separates them.

## What was measured or read

- Four long chats of this PC, between two compactions (estimate, 4 letters a token): 285k to 347k tokens, of which only 36k to 63k are words (yours, the model's, the last summary). The rest, 80 to 90%, is tool calls and their output.
- So all the words of a full chat fit into 200k. No summary is needed for that.
- Claude's cache: a cached read costs 0.05 of the normal price on Opus 5.6, and lives up to an hour with the 1h setting. Each model has its own.
- The cache is only found when the new part is under 20 blocks (runs of tool calls count as one). A long stretch of Codex work goes past that, so Claude would reread everything even within the hour, unless the request also marks the place where Claude stopped.
- A plugin can refuse a compaction (`session.compact`, `{ skip }`), and sees and changes every request to a model (`http.fetch`, which the agents use since today).
- T3 Code gives a new provider the history as text up to a limit, with a list of what was left out.

## The design

**One full record, one view per model.** The chat on the disk stays whole. What a model gets is made from it on the way out, in one place: the chat's hook on every model request.

| Case | What the model gets |
|---|---|
| Small model joins | All words, the newest tool output whole, older output as one line each ("Read router.js, 163 lines, #a41") |
| It needs an old one | A tool, `recall`, brings back exactly that output from the record |
| Same model comes back | Its own old view, unchanged, plus what is new. Its cache still fits |
| Claude back within the hour | Exactly what it had, marked where it stopped, plus the others' work: words whole, output as lines |
| Claude back later | The cache is gone. It gets the lean view, so about a fifth, and can recall the rest |
| Words alone don't fit | Only the oldest are summed up, only in that model's view |

Rules:
- A view only grows at the end. It is rebuilt in one go when it is 85% full, down to 50%, since every change in the middle throws the cache away.
- The engine of a small model is told it has room for 1M, so it never compacts. Only Claude's own limit may compact the chat, as now.
- A call and its result always stay together, and lines are made by code, not by a model: no cost and nothing made up.
- Agents get their task and not the chat, as now. An agent that is asked again goes on in its own talk.

## Tried, 2026-12-28

With the installed Claude Code 2.1.358 and stand-in servers. Six to eight turns of about 52k tokens (4 letters a token), a new engine for each, Claude first and last.

| The small model's engine is told | What happened |
|---|---|
| Room for 100k (what a small local model gets today) | It compacted the chat at once. Claude came back without parts 1 and 2: the bug |
| Room for 100k, and a hook refuses the compaction | Nothing lost, but the small model can't answer: "Prompt is too long", and no request is sent |
| Room for 1M | No compaction, the request goes out whole, Claude has all parts after it |

So `CLAUDE_CODE_MAX_CONTEXT_TOKENS` must say 1M for every model of others, and the view has to fit, since nothing else stops a request that is too big then. The full record survives the change of model and engine. The refusal is not needed.

Without any limit set, `gpt-6-sol` did not compact at about 377k either. So today a Codex chat past its real room (272k for most of its models) isn't compacted but sent too big.

The same with Claude's own older models: Opus 5.6 to Opus 4.5 (200k), with a server that refuses more than 200k as the real one does. Claude Code sends the chat whole, is refused, lets the chat be summed up, and Opus 5.6 comes back without parts 1 to 3. A Claude model doesn't go through our router, so the view must be made in the chat's own hook (`http.fetch`) and not in the router. Then it is one place for all models.

## The brief: our own compacter

The user's idea: sort what matters by goal, paths, tools, what was tried and failed, and findings, with .md files for the detail.

How others do it (code read; the table for twelve of them is in `E:\Projects\Vault\ClaudeVault\docs\Chat Compaction Research.md`):

| Who | Way |
|---|---|
| Claude Code | One model call writes nine sections as prose, from request and concepts to files, errors, all user messages and next step. No section for what failed or for exact values. The model lists the user's messages from memory |
| .dsh | Rules on top of that: limits word for word, "Tried, failed:", exact values, UNVERIFIED. The user's own words and the changed files come from the chat's file by code |
| T3 Code | No model at a switch. By default 16k tokens: newest request, newest answer, first request, latest result, latest file change, then words from new to old. Tool output is left out, with ids to read it back |
| Hermes | Old tool output becomes one line, limits quoted, a pointer to search the old chat |

Ours takes the best of each:

1. **By code, never from memory:** the user's words, paths read and changed, commands that worked or failed, exact values as they stood in the output.
2. **By the big model, while it still has the chat in its cache:** goal, decisions and why, tried and failed, findings with their proof, open work. It is asked before the switch, so the small model never has to sum up what it can't read.
3. **As files, one per topic,** in the chat's own folder under Venclave's data, not in the project: `brief.md` with goal, limits, paths, state and next step (a few thousand tokens, always shown), and `findings.md`, `tried.md`, `files.md`, `commands.md`, opened when needed.

A model reads all of a request, so the order alone does little. What helps is that the brief is short and the detail stays outside until it is asked for.

A small model then gets: the brief, all words, the newest tool output, and one line for each older one.
The same brief can take the place of Claude Code's own summary when Claude's 1M is full (`session.compact` lets a plugin answer with its own messages).

## Small text, same value: tried on `docs/PLUGINS.md`

35 questions, written by the local Qwen from the original before the short versions existed, answered and graded by the same Qwen (temperature 0). Tokens by OpenAI's o200k counter.

| What it got | Right | Tokens read | Seconds |
|---|---|---|---|
| Nothing | 0 of 35 | 21 | 0.18 |
| The original | 33 | 4461 | 1.88 |
| Dense: every fact, no filler | 32 | 2698 | 0.99 |
| Map of 249 tokens, then one or two parts of the dense text | 33 | 733 | 2.69 |

Later, with other work on the graphics card, beside the original at the same moment (1.44 s): a database with a search index (SQLite FTS5, one row per line of the dense text), searched by code with the question, the six best lines sent along.

| What it got | Right | Tokens read | Seconds |
|---|---|---|---|
| Six lines found by the database | 30 of 35 | 352 | 0.46, of it 0.0002 for the search |

Three of its five wrong answers were "NOT IN THE TEXT": the search had missed the line, and the model said so. So: search first, and only then let the model open a part from the map. Not tried yet together.

- The map with fetching reads 6 times less for the same score. It costs a second request, so one question takes longer.
- Too short hurts: "short instruction (little room)" no longer said why, and one question went wrong by it. Keep the "because".
- A wrong part chosen from the map gives a wrong answer that sounds right. The map must say what each part answers.
- It is one file, one small model and one run, and that model wrote the exam. One or two answers of difference mean nothing here.

## Not known yet

Does the mark where Claude stopped really give the cache back after a long stretch of Codex? The docs say so, only a real request shows it.

## Finish line

- Claude, Codex for 100 steps, Claude within the hour: at least 95% of what Claude had comes from the cache.
- A 460k chat to a 200k model: keep every word. The view normally moves between 50% and 85% of the room, not a fixed first-request limit.
- After that Claude has the same history as before, byte for byte, and no compaction ran.
- `recall` returns the exact output, also after a restart.
- Any error in making a view: the request is refused with a clear message, never sent too big or half empty.

## Order

1. Done: the trials with stand-in servers. The one about the cache comes with step 4, in a real, small chat.
2. The view for small models, with `recall`: first only by code.
3. The brief, and whether it beats Claude Code's summary: ask both the same 20 questions about a real long chat (paths, what failed, limits, decisions).
4. The way back to Claude.
5. A line in the switch menu: what this switch will read, and how much of it is cached.

## Database and map together, 2026-12-28

The database first, the map only when the answer isn't in its lines: 33 of 35 right with 430 tokens, as good as the original with a tenth of the tokens. 2.13 s on average against 1.18 s for the original at that moment, with other work on the graphics card. The map was needed three times.

## What exists since 2026-12-28

- `plugins/ChatSearch`: all words of all chats in SQLite FTS5, with the file and place of each message. 20 GB in 37 to 46 s, 59 MB, about 3 ms a search. It holds no tool calls and no output yet: `recall` needs those too, so that is the first step.
- One compressed block per MB (zstd) made this chat's 143 MB file 32 MB, with every byte back. For old chats only, since Claude Code needs its own file for an open one.
- With Anthropic's address Claude Code sends only new messages after a chat's first request (`thread: continue`), the server has the rest. A view of our own must start a new thread; the answer `thread_not_found` makes Claude Code send the whole chat again. Not tried yet for Claude's own models.

## Step 2, how it is built (2026-12-28)

One function, `view(request, room)`: the whole request of Claude Code goes in, the one for the small model comes out. It keeps nothing between calls.

- **Where it cuts comes only from the chat.** It walks from the first message and adds up sizes. Each time the view would reach 85% of the room, everything older is made lean until it is at 50%, and the walk goes on. Between cuts the prefix stays byte-identical as messages are appended only while system, tools and room stay unchanged. Actual cache hits remain unverified.
- **Lean** means: words stay whole. An old tool result becomes one line with its call's id. Of an old call, long inputs (a written file) become a line too. Call and result stay a pair.
- **The lines are made from the request itself**, not from the database, so making a view waits for nothing.
- **`recall(id)`** is a tool of the chat. It asks ChatSearch for the exact output.
- **Doesn't fit even so?** Only then, `view` uses `brief` for older messages (up to 25% of input room after system and tools), cutting in 20% steps at turn boundaries. It keeps the lean tail and restores the entire newest exchange. If that cannot fit, refuse. No model, saved state or change to the answer allowance. Goals and decisions may be missing.
- **Room trial:** 460,057 synthetic tokens fit a 32k input, 2 front changes in 60 additions. Stand-in engine main/helper: system 1870/130, tools 11726/3879, total fixed 13677/4091. Reserve 8/16/32k for answers at 32/64/128k. With those fixed costs and recall off, last 61 user boundaries per chat: main 293/304/304 of 305, helper 302/304/304. One malformed boundary failed at every size. View estimates only, not network acceptance: the router rejects bodies above 128 MiB.
- **Speed:** skip raw sizing once surviving envelopes or the lean prefix prove overflow. No shared cache. Five final main 32k outcomes matched full sizing. Mean/worst ms by chat: 253/966, 27/30, 83/123, 48/135, 104/285. Missed 50/100. Largest: 72,806 messages, original 1060 ms including 791 raw sizing, one 40 ms brief. Warm single lean sizing pass alone 143–153 ms; exact prefix steps still need every lean size. JSON stringify/parse in batches took 1048 ms separately.

- **Worker trial:** 64 KiB inline (2.1 ms mean on dense short messages). Above that, transfer the raw buffer to one lazy worker, return finished bytes and transfer the original back for retries. FIFO, 32 waiting slots, 256 MiB together, 5 s running and 15 s total from submission, 3 min idle or plugin stop releases it. Five largest transcripts exceed transport limits, so tested latest user-ending tails capped at 120 MiB, 32k model. Event-loop histogram peak ms inline 130/116/131/145/152, worker 16/16/16/16/16. Preparation including worker handoff, not HTTP or transcript loading. Identical bytes 5/5. Worker elapsed ms 151/138/139/160/161 (4839 ms spare at worst).

Pieces, each works alone:
1. The function, with measurements on real chats. Nothing uses it yet.
2. `recall` as a tool in chats with another provider's model.
3. The router runs the view after `plain()` so it counts the tools actually sent, and those engines are told they have room for 1M.
4. The same for Claude's own 200k models, in the chat's hook.

## Piece 3, what was found (2026-12-28)

With the installed Claude Code 2.1.358 and dummy servers, history of about 455k:

| The small model's room | Requests | Largest, with the answer | Start that stays the same |
|---|---|---|---|
| 200k | 6 | 126,987 | 99.97% |
| 32k | 6 | 28,354 | 99.80% |

- No compaction ran, all words were in every request, `recall` gave the exact output, and Claude's history was the same to the byte afterwards.
- HTTP 400 with plain words leaves the chat alone. "prompt is too long" and 413 make Claude Code compact, so the router never passes those on.
- Rooms: Codex from its `models_cache.json` (258,400 or 475,000), DeepSeek from its list (1,048,576), llama.cpp from `/props`, Ollama from `/api/ps`, else 32,000.
- Only a room that a provider names as a number in a refusal is remembered, until its list says something else. One that refuses without a number costs a second request each time.
- Not proven: the real limits, and how much of the cache really holds at Codex and DeepSeek.

## Routed voice calls

A routed call keeps text in the page. The next WebRTC initialization after a Talk click claims the pending model once. The existing loopback `/v1/messages` route sends that model's provider the latest spoken text and recent same-call exchanges. The budget is 8,000 UTF-16 units, charging 40 per message for structure. It drops oldest exchanges first and keeps at most the last 7,960 units of an oversized message. This allows more short exchanges without another read or request. Successful replies enter memory after replay; errors do not. The existing speech path can still send reply text to Claude's speech service. Memory adds no storage, logging or destinations.

The Talk click can identify the chat pane through `data-session-id`, but there is no existing ordered transcript reader for this path, so pre-call chat is not sent. A new WebRTC initialization on the active socket clears its history and needs a new routed click. An abandoned click stays pending until the next Talk click or WebRTC initialization; there is no timeout. A WebRTC initialization without another click can therefore claim the abandoned target. Stand-in tests cover delayed handoff and migration from v9 on new sockets; existing v9 sockets stay native. Old anonymous listeners cannot be detached retroactively.

An interruption before an assistant `agent_chat_line` cancels the provider request and passes native events through until the next such marker. The first user line after it routes again. This uses the same assistant marker the original code used to end buffering; it is not proof that the marker belongs to a specific sentence. Live ordering, including whether another end marker can arrive after that next user line, audio playback, and latency were not tested.

## The brief's second half: goals, decisions, what failed (plan, 2026-12-28)

Installed since 10:54: the half made by code (`brief.js`), only for chats that don't fit otherwise.

What code can't tell: the goal, why something was decided, what was tried and failed, which finding is proven. Only a model that has read the chat can.

1. **Trial first, nothing wired in.** One long transcript that already ran on Codex, so nothing new leaves this PC. The big model writes the notes once, at most 3,000 tokens, in fixed parts: goal, limits, decisions with their because, tried and failed, findings with proof, open work. Each line names the message or call it comes from; a line without a source is dropped by code.
2. **20 questions** made from the transcript by another model, with the answers. A small model answers them from: the code brief alone, the same room with the notes in it, and a summary written with Claude Code's nine sections.
3. **It is built only if** the notes give at least 3 more right answers of 20 than the best of the others, with no wrong statement in them that the transcript contradicts.
4. Open until then: who asks the big model and when. Before a switch it costs one request on a chat that is still in the cache; asking all the time would cost it on every chat.

### What the trial said (2026-12-28)

One chat of 474k tokens (a Codex agent's own), 20 questions and the key written before anyone saw the texts, answered by `gpt-6-luna`, scored by hand by the one who wrote them.

| What the small model got | Tokens | Right of 20 |
|---|---:|---:|
| Code brief as installed | 7,953 | 12 |
| Code brief and the model's last text of each turn, by code | 7,981 | 18 |
| Big model's notes and code brief | 7,953 | 18 |
| Summary with Claude Code's nine sections | 2,991 | 17 |

- So no big model is asked at a switch. The reports of each turn already hold the findings and numbers, and cost nothing.
- The idea for the reports came after seeing which answers were missing, so 18 is a little flattering. One chat with very detailed messages; try a normal one before trusting the numbers.
- A trap: messages from another chat or a coordinator carry `isMeta` in the transcript but not in the request. Texts for a trial have to be made from what the request really holds. The big model's notes were scored with that mistake in their brief part.
- What a model says about its own name is no proof; look at `model` in the transcript.
