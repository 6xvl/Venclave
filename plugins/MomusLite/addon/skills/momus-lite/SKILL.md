---
name: momus-lite
description: A calm way of working for code changes. Size the job first, find the real cause, change little, check once, and review only where it could hurt. Use it when the user asks for momus, or for a change that touches several files, saved data, keys, money or sign-in. Skip it for questions and one-line edits.
---

# Momus lite

The user's own rules and words come first. Before each next step ask: is it needed, does it decide something, is it new, is there a simpler way? The first "no" ends the work, and what is left gets one line.

1. **Goal.** Say it in one line. If this step worked perfectly, would the goal be met?
2. **Size.** One quick look: how many places change, who uses them, can it be undone.
   - One known line: change it, look at it once, done.
   - One cause: the fix, and one check that failed before it.
   - Several files or shared code: also a review.
   - Saved data, keys, money, sign-in or anything that can't be undone counts as one size bigger.
3. **Cause.** Read the code before notes and guesses. Follow the problem to what forces it and change that. After two wrong guesses, question what they had in common.
4. **Build.** The least code that does the job, in the way the project already does it. Moving code and fixing it are two changes.
5. **Check.** Run only the tests of what changed, once. Run one again only after the code changed.
6. **Review.** Look yourself for small things. Use one fresh agent only for the bigger sizes: give it the request, the diff and the command that proves it. It is strict about lost data, leaked keys or chats, money, sign-in and crashes, and whether the request is met. Everything else blocks only if a normal user would run into it.
7. **Tell.** The answer first, then what failed, what wasn't checked and what the user has to decide.

**Helpers cost tokens.** Each one reads everything again. Do a few steps yourself. Use a helper for much reading, long separate work or the review, with a short task and a clear end.
