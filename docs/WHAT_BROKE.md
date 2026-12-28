# What broke while building this

**The server would not start.** Dreamshift was installed with `--ignore-scripts`, so `node-pty` had no native module and the server ended at its first import. `pnpm rebuild node-pty` fixes it (it needs Python, make and a C++ compiler).

**The planned "Repeated send" chat could never repeat anything.** The plan was: the server dies before it answers, so the app sends again. But the server answers a reply *before* its first save, so at every kill point the app already had its OK. The script now drops that first answer on purpose, as a lost connection would. The apps do resend in that case: `web/connection.ts` in Dreamshift, up to 30 seconds, with the same `Idempotency-Key`.

**Write numbers move between runs.** Dreamshift saves `issues.json` and the chat's title on its own schedule, so "write 12" is not always the same file. A kill point is now a file and a count, such as `rename tasks.json #1`. The number is only its place in the recorded list.

**The restart note repeats text.** After a restart Dreamshift tells the agent which question is still open, with the question's words. With the test's unique word in the question, rule 3 would have counted a message twice that came once. The question now carries no word; only the options do.

**Two servers got the same port.** In the second full sweep one re-run ended with "Port 41745 is in use". Asking the system for any free port and then starting a server on it leaves a gap in which another server can get the same port. The sweep marked that kill point as an error of the tester, not as a result. Ports are now handed out in order, and never twice.

**Red squares are easy to misread.** The fake model answers in milliseconds, so the whole chat happens inside the one second before `tasks.json` is saved, and almost every kill in "New chat" loses it. That does not mean most crashes lose a chat. With a real model the same loss needs a crash within about a second of sending. The page and the README say so.
