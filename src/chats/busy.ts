import type { Chat } from './chat.ts';

export default {
  name: 'busy',
  title: 'Message while busy',
  about: 'The model holds its answer while a second message arrives.',
  async setup(p) {
    p.model.hold();
    await p.newChat((p.words.first = p.word('say')));
    await p.modelHeard(p.words.first);
    await p.saved();
  },
  async play(p) {
    await p.reply((p.words.second = p.word('say')));
    p.model.release();
  },
} satisfies Chat;
