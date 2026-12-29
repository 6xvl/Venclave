# Claude's device check, in plain words

Claude Desktop runs a device check when you sign in. People in the community call it
**umber-finch**, after the name inside the app. This page says what it is, when it
runs, and what it looks at, so you know what the app does on your machine. It does not
tell you how to defeat it, and Venclave does not change it.

The deep reverse-engineering was done by **LiteLoaderCC** and written up in Chinese; the
original is linked at the end. DeepSeek checked the parts that matter for us against the
current Windows build on 2026-12-27. This page is the short, English version.

## What it is

When you sign in, the app gathers a set of facts about your computer, signs them with a
key kept on the machine, and sends them to Anthropic. In return it gets a token that says
"this device is allowed". It is a sign-in check, like a bank asking which device you are
logging in from, not something that watches you while you work.

## When it runs

- **Only on a real sign-in**, or when your account changes (you switch accounts, or a
  session is moved to this machine).
- **Never just from starting Claude.** Opening and closing the app does not trigger it.
- **Signing in while already signed in does nothing.** To see it fire, sign out fully,
  then sign back in.
- A switch on Anthropic's side can hold it back, so even a sign-in does not always run it.
  Your machine cannot force it to run, and cannot stop the server from asking for it.

## What it looks at

The check asks your system about roughly three dozen things and groups them like this:

| Group | Examples |
|---|---|
| Security chip | whether a TPM is present and what it reports |
| Windows safety | Windows Security Center, Defender's state |
| Is this a real machine | signs of a virtual machine, a debugger, or a hooked app |
| Network | your addresses and which ports answer |
| Hardware | identifiers that stay the same across restarts |

These are the kinds of questions it can ask, not a promise that every one is sent every
time. The point of the mix is to tell one real, steady machine apart from a throwaway one.

## How it is sealed

The facts do not travel in the open. The app has one place that builds them, one worker
that answers the detailed questions, and one key on the machine (a P-384 key, kept by the
hardware where it can) that signs the result. Because it is signed on your machine, the
answer is tied to that machine and cannot be copied to another one.

## What this means for you

- It runs at sign-in, briefly, and then you get a token. It is not a background monitor.
- The facts are about the computer (its chips, its network, whether it looks real), not
  about your chats or your files.
- Venclave leaves this alone. We document it so you know what the app you run actually
  does, in words you can read.

## Where this comes from

- LiteLoaderCC's full technical report (Chinese):
  `https://github.com/LiteLoaderCC/LiteloaderCC/blob/main/docs/device-check-umber-finch-conclusions.md`
- Checked against the current Windows desktop build. Names and details can change between
  versions; treat this as a picture of how it works, not a line-by-line spec.
