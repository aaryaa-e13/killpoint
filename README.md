# Killpoint

A crash tester for [Dreamshift](https://github.com/dreamshiftdev/dreamshift). It kills a Dreamshift server at every moment it saves something, starts it again, and checks that no message was lost, repeated or stuck.

Killpoint is an independent project and not made by the Dreamshift team.

## What it found

Two full sweeps of Dreamshift `869c0cf` (22 December 2026), 617 and 615 kills at 266 kill points. They agree on 265 of the 266; the other one was a port clash in the tester, since fixed.

| Chat | Kill points | A bug rule broke every time | What is lost |
| --- | --- | --- | --- |
| New chat | 52 | 47 | The server said OK, and after the restart the chat does not exist |
| Reply | 32 | 10 | The reply is in the chat, but the agent never gets it |
| Question | 62 | 12 | The same, for a picked option |
| Message while busy | 50 | 7 | The same, for a message sent while the agent works |
| Repeated send | 32 | 31 | A reply whose answer got lost is in the chat twice |
| Tool step | 38 | 0 | |

Ten more kill points broke only rule 7: the agent remembers an answer that the chat never shows. All files still opened after every kill, no chat hung, and no command ran twice.

**These counts are not likelihoods.** See "What it does not tell you" below. The full results are in [results/](results).

The lost new chat is reported to Dreamshift as [#8627](https://github.com/dreamshiftdev/dreamshift/issues/8627). That report names a newer version, `60cf21f` (28 December 2026): there the lost new chat was reproduced with [docs/repro.sh](docs/repro.sh), 3 times out of 3. The full sweeps and the results page are from `869c0cf` only.

Killpoint also tested a fix. Saving a new chat at once looked like enough, but the sweep then found the first message in the chat twice, because the restart sends it again. With [both changes](docs/keep-new-chat.patch) all 56 kill points of "New chat" are green.

## Run it

You need Linux, macOS or WSL, Node 22.18 or newer, and Dreamshift cloned next to this folder:

```bash
git clone https://github.com/dreamshiftdev/dreamshift
cd dreamshift && pnpm install && cd ../killpoint
npm install

npm run once -- --chat new                                  # no kill: lists every save
npm run once -- --chat new --at 25 --when before            # kill just before save 25
npm run sweep -- --jobs 4 --name first                      # every save, before and after
npm run sweep -- --jobs 4 --name second                     # the same again, to see if the results agree
npm run compare -- runs/first/summary.json runs/second/summary.json
npm test
```

`DREAMSHIFT_DIR` points to a checkout somewhere else. Every server gets its own home, data folder and port, and everything that would send something out is switched off. Your own Dreamshift is not touched. `--out` puts a single run in a folder of your choice, which must be new or empty. A sweep of all six chats is about 600 kills: 15 minutes with `--jobs 8` on 4 cores.

## How it works

1. **Record.** Play a chat once without a kill and list every save.
2. **Kill.** Play it again in a fresh server and `SIGKILL` it just before or just after one of those saves.
3. **Restart.** Start the server on the same data and wait until the chat comes to rest.
4. **Check** eight rules, and repeat for every save.

A small file loaded ahead of the server ([`src/killswitch.mjs`](src/killswitch.mjs)) counts the saves and does the killing. Dreamshift's own code stays unchanged. The model is a fake that always answers the same way and logs everything it is sent.

A red result has to earn it: the same chat must pass every rule without a kill, and the same rule must break in the first run and in three re-runs.

| | Rule | If broken |
| --- | --- | --- |
| 1 | An accepted message is in its chat exactly once | bug |
| 2 | The agent receives every accepted message | bug |
| 3 | The agent receives it only once | bug |
| 4 | An open question stays open, once | bug |
| 5 | No chat hangs | bug |
| 6 | Saved files still open | bug |
| 7 | No answer goes missing | question |
| 8 | A tool step runs once | question |

"Accepted" means the server answered with a 2xx code. A message that got no answer may be kept or lost.

## What it does not tell you

- **How likely a loss is.** The fake model answers in milliseconds, so a whole chat fits into the second before `tasks.json` is saved. With a real model, the loss needs a crash within about a second of sending.
- Anything about a normal stop or an update. Those save everything first. Every result here needs a hard kill.
- What a power cut does. After `SIGKILL` the system still puts finished writes on the disk; a power cut may not.
- The apps. Killpoint talks to the server's API.
- How Dreamshift reconnects to Claude Code or Codex. It runs Dreamshift's own agent loop.
- Asynchronous saves. They are listed in `writes.jsonl` but are no kill points.

## The results page

```bash
npm run page -- results/sweep-1.json     # copy a sweep into the page
cd web && npm install && npm run dev
```

## More

- [docs/repro.sh](docs/repro.sh): the two main results with only `curl` and `kill -9`
- [docs/WHAT_BROKE.md](docs/WHAT_BROKE.md): what went wrong while building this
- [docs/EXPLAIN.md](docs/EXPLAIN.md): how it works in detail, and why

The idea of killing a system on purpose and verifying what is left comes from [Valkyrie](https://github.com/aaryaa-e13/valkyrie-telemetry-pipeline).
