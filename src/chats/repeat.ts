import type { Chat, Person } from './chat.ts';

/** What every Dreamshift app does with a send that got no answer: the same request again, with the same
 *  Idempotency-Key, for up to 30 seconds (web/connection.ts and web/api.ts in Dreamshift). */
const again = (p: Person) => p.reply(p.words.second, { key: p.words.key });

export default {
  name: 'repeat',
  title: 'Repeated send',
  about: 'The answer to a reply gets lost on the way, so the app sends the reply again with the same Idempotency-Key.',
  async setup(p) {
    await p.newChat((p.words.first = p.word('say')));
    await p.settle();
    await p.saved();
  },
  async play(p) {
    p.words.second = p.word('say');
    p.words.key = `killpoint:${p.words.second}`;
    await p.reply(p.words.second, { key: p.words.key, lost: true });
    await p.settle();
    await again(p);
  },
  async retry(p) {
    if (!p.accepted.some((a) => a.word === p.words.second)) await again(p);
  },
} satisfies Chat;
