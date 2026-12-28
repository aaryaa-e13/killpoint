import type { Chat } from './chat.ts';

export default {
  name: 'reply',
  title: 'Reply',
  about: 'A finished chat gets a second message.',
  async setup(p) {
    await p.newChat((p.words.first = p.word('say')));
    await p.settle();
    await p.saved();
  },
  async play(p) {
    await p.reply((p.words.second = p.word('say')));
  },
} satisfies Chat;
