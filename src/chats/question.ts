import { ServerDied, until } from '../server.ts';
import type { Chat, Person } from './chat.ts';

/** Picks the first option of the open card, if there is one. */
async function answer(p: Person) {
  const { open } = await p.cards();
  if (open.length) await p.pick(p.words.ask, open.at(-1)!);
}

export default {
  name: 'question',
  title: 'Question',
  about: 'The agent asks, the person picks an option, done.',
  // The chat is saved and at work before the counting starts: losing a new chat is the first chat's test.
  async setup(p) {
    p.model.hold();
    await p.newChat((p.words.ask = p.word('ask')));
    await p.modelHeard(p.words.ask);
    await p.saved();
  },
  async play(p) {
    p.model.release();
    await until('the question card', async () => {
      if (!p.server.alive) throw new ServerDied('the server died');
      return (await p.cards()).open.length > 0;
    });
    // A person reads the question first; by then the turn that asked it is over.
    await p.settle();
    await answer(p);
  },
  // The card is still there after the restart: the person answers it now, unless their pick was accepted before.
  async resume(p) {
    if (!p.accepted.some((a) => a.kind === 'pick')) await answer(p);
  },
} satisfies Chat;
