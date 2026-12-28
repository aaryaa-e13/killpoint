# Learn Killpoint in three days

The goal is to explain every rule and one red square without notes. Read the code beside this page; it is about 1,100 lines.

## Day 1: what happens in one kill

1. Run `bash ../killpoint/docs/repro.sh` from the Dreamshift folder. It shows the two main results with only `curl` and `kill -9`.
2. Do it by hand once: start a throwaway server (the settings are in `src/server.ts`, `cleanEnv`), open it in the browser, start a chat, `kill -9` the server within a second, start it again.
3. Run `npm run once -- --chat new`. The list it prints is every save of one chat, in order.
4. Read `src/killswitch.mjs`, then `src/play.ts`. `playOnce` is one run from top to bottom.

**Which of the three files is saved last, and why does that matter?**
`tasks.json`, the list of chats. The chat's messages are added to `events/<id>.jsonl` at once and the agent's memory is saved after every step, but `tasks.json` waits up to a second so that a busy server does not rewrite a big file all the time. A restart reads only `tasks.json` to find out which chats exist and which were working. If the server dies in that second, the messages are on disk and nothing points to them.

**Why is killing just before a write different from killing just after it?**
Before: the server may already have said OK to something that is not on disk. That shows broken promises. After: this file is new and the next one is still old. That shows files that disagree.

**Why does SIGKILL matter?** The process cannot catch it, so none of its "save on the way out" code runs. It is what the system does when memory runs out. A power cut is harsher still: it can also lose writes the system has not put on the disk. Killpoint does not test that.

## Day 2: the rules

Read `src/rules.ts` with `test/rules.test.ts` beside it. Then write them yourself: empty the body of one rule, run `npm test`, and make its test pass again without looking. Do all eight. After that the rules are yours to explain.

| Rule | The one sentence to remember |
| --- | --- |
| 1. In the chat once | A 2xx answer is a promise. No answer means no promise, so losing that message is fine. |
| 2. Agent receives it | Being shown in the chat is not enough; the fake model's log proves the agent got it. |
| 3. Only once | Counted in the agent's memory, because every request to a model repeats the whole conversation. |
| 4. Question once | Checked twice: after the restart, and after the person answered. |
| 5. No hang | At rest means not busy, an empty queue and not "working", within 60 seconds. |
| 6. Files open | A half line at the very end is fine: nobody was told it was saved. |
| 7. No lost answer | The agent remembers saying it, so the chat must show it. A question, not a bug. |
| 8. Tool once | The command adds a line to a file; count the lines. A question, not a bug. |

**How do you know a red result is Dreamshift's fault and not the tester's?**
Four reasons. The same chat without a kill passes every rule. A red square failed the same rule four times out of four. A second full sweep gave the same colour at 265 of 266 kill points, and the other was a port clash in the tester. And the main results also happen with `docs/repro.sh`, which uses none of Killpoint's code.

## Day 3: the result

Open the page, pick a red square in "New chat" and tell its story out loud in under a minute: what was sent, what the server answered, what it was about to save, what was there after the restart.

**What does this cost a real user, and when would it happen to them?**
They send a message, see it accepted, and the server dies within about a second: out of memory, a forced stop, a crash. After the restart a new chat is gone from the list, or a reply sits in the chat with no answer and nothing says so. It is rare. It matters because nothing tells the person.

**Isn't it simply a bug to wait a second before saving?** No, it is a trade. Commit `8d0a4dc` says why: `tasks.json` was 37 MB and was rewritten about 28 times a minute. The comment in `server/store.ts` accepts that a crash loses up to a second "of the task list's own fields". For an old chat that is a field. For a new chat it is the whole chat. That difference is the finding.

**What would you change?** Save at once when a chat is created, and keep the one-second wait for everything else. That alone is not enough, and Killpoint showed it: the restart then sends the first message again, so it stands in the chat twice. The second change hands over the message that is already there. `docs/keep-new-chat.patch` has both, and with it all 56 kill points of "New chat" are green. This is a good story to tell: the tester caught a wrong fix.

**What can't it find?** Anything in the apps, in how Dreamshift reconnects to Claude Code or Codex, in asynchronous saves (listed in `writes.jsonl` but never a kill point), and losses that need a power cut.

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
