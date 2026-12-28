import type { Chat } from './chat.ts';

export default {
  name: 'new',
  title: 'New chat',
  about: 'One message, one answer, done.',
  async play(p) {
    await p.newChat((p.words.first = p.word('say')));
  },
} satisfies Chat;
