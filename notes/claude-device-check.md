# What Claude asks your computer

Claude for Windows can check the computer it runs on. The app calls this check **umber finch**.

![Scout sits on a laptop. Eight subjects point at it: you (user name, region), security (Defender, BitLocker), the machine (chips, disk), network (proxy, remote access), whether it is the same computer as before (IDs, a hardware key), whether it is real or virtual, tools that change Claude, and how often keys and mouse are used, not what is typed.](device-check/what.webp)

![A timeline of two days. Opening Claude can start the check the first time each day, and not again that day. Signing in can start it every time. Both only while Anthropic has it switched on.](device-check/when.webp)

![The answers go from your computer to Anthropic. No question about chats was seen. What happens to the answers after that is not known.](device-check/where.webp)

## How sure is this?

**The check is real.** We found its code in version 20.3155.1 on our own PC. Venclave's privacy plugins are built around it.

**Other people reported it too.** A public report from 25 December 2026 describes the same check. They ran it once on Windows and counted 153 questions. Many details on this page come from them. Being asked does not prove being sent.

**It looks gone in 20.3155.2.** The name is no longer in the app. It could still come back, or run under a new name.

**Chats: a good sign, not a promise.** The report saw no question that reads them, but some commands are still not understood.
