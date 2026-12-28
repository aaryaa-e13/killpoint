import type { Chat } from './chat.ts';

export default {
  name: 'tool',
  title: 'Tool step',
  about: 'The agent runs a command that adds one line to a file.',
  async setup(p) {
    p.model.hold();
    await p.newChat((p.words.first = p.word('tool')));
    await p.modelHeard(p.words.first);
    await p.saved();
  },
  async play(p) {
    p.model.release();
  },
} satisfies Chat;
