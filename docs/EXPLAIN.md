# How Killpoint works, and why

About 1,100 lines of TypeScript. [The README](../README.md) has the results and the commands; this page has the reasons.

## What happens in one kill

`playOnce` in `src/play.ts` is one run from top to bottom: play a chat, kill the server at one save, restart it on the same data, collect what is left, check the rules. `npm run once -- --chat new` prints every save of one chat in order.

### Three files, saved at different moments

A chat's messages are added to `events/<id>.jsonl` at once, and the agent's memory is saved after every step. `tasks.json`, the list of chats, waits up to a second, so that a busy server does not rewrite a big file all the time. A restart reads only `tasks.json` to find out which chats exist and which were working. If the server dies in that second, the messages are on disk and nothing points to them.

### Killing before and after a save

- **Just before:** the server may already have said OK to something that is not on disk. That shows broken promises.
- **Just after:** this file is new and the next one is still old. That shows files that disagree.

### Why SIGKILL

The process cannot catch it, so none of its "save on the way out" code runs. It is what the system does when memory runs out. A power cut is harsher still: it can also lose writes the system has not put on the disk. Killpoint does not test that.

## The rules

They are in `src/rules.ts`, with a test for each in `test/rules.test.ts`.

| Rule | Reasoning |
| --- | --- |
| 1. In the chat once | A 2xx answer is a promise. No answer means no promise, so losing that message is fine. |
| 2. Agent receives it | Being shown in the chat is not enough; the fake model's log proves the agent got it. |
| 3. Only once | Counted in the agent's memory, because every request to a model repeats the whole conversation. |
| 4. Question once | Checked twice: after the restart, and after the person answered. |
| 5. No hang | At rest means not busy, an empty queue and not "working", within 60 seconds. |
| 6. Files open | A half line at the very end is fine: nobody was told it was saved. |
| 7. No lost answer | The agent remembers saying it, so the chat must show it. A question, not a bug. |
| 8. Tool once | The command adds a line to a file; the lines are counted. A question, not a bug. |

## Why a red result points at Dreamshift and not at the tester

- The same chat without a kill passes every rule.
- A red square failed the same rule four times out of four.
- A second full sweep gave the same colour at 265 of 266 kill points. The other was a port clash in the tester, since fixed.
- The two main results also happen with `docs/repro.sh`, which uses none of Killpoint's code.

## The lost new chat

**The effect.** Someone sends a message, sees it accepted, and the server dies within about a second: out of memory, a forced stop, a crash. After the restart a new chat is gone from the list, or a reply sits in the chat with no answer. It is rare, but nothing tells the person.

**Waiting a second is a trade, not a mistake.** Dreamshift's commit `8d0a4dc` gives the reason: `tasks.json` was 37 MB and was rewritten about 28 times a minute. The comment in `server/store.ts` accepts that a crash loses up to a second "of the task list's own fields". For an old chat that is a field. For a new chat it is the whole chat.

**The fix needs two changes.** Saving at once when a chat is created, and keeping the one-second wait for everything else, is not enough: the restart then sends the first message again, so it stands in the chat twice. The second change hands over the message that is already there. [keep-new-chat.patch](keep-new-chat.patch) has both, and with it all 56 kill points of "New chat" are green on `869c0cf`.

## What it cannot find

Anything in the apps, in how Dreamshift reconnects to Claude Code or Codex, in asynchronous saves (listed in `writes.jsonl` but never a kill point), and losses that need a power cut.

## Where things are

| File | What it does |
| --- | --- |
| `src/killswitch.mjs` | Loaded ahead of the server. Counts saves and kills at one of them. |
| `src/server.ts` | Starts, kills and restarts a throwaway Dreamshift. |
| `src/model.ts` | The fake model. `decide` picks its next step from the conversation alone. |
| `src/chats/` | Six short scripts of what a person does. |
| `src/play.ts` | One run: play, kill, restart, collect, check. |
| `src/rules.ts` | The eight rules. |
| `src/sweep.ts`, `src/compare.ts` | Every kill point, and whether two sweeps agree. |
