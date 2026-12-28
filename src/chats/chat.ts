// What every chat script gets to work with: a person's side of one conversation.
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { optionsFor, type FakeModel } from '../model.ts';
import type { Accepted } from '../rules.ts';
import { ServerDied, sleep, until, type Row, type Server } from '../server.ts';

export type Chat = {
  name: string;
  title: string;
  about: string;
  /** Before the kill switch counts: everything the test needs but does not test. */
  setup?: (p: Person) => Promise<void>;
  /** The part under test. The server may die at any point in here. */
  play: (p: Person) => Promise<void>;
  /** What the person still does after the restart, once the chat came to rest. */
  resume?: (p: Person) => Promise<void>;
  /** What the person's app does by itself as soon as the server is back. */
  retry?: (p: Person) => Promise<void>;
};

export class Person {
  readonly server: Server;
  readonly model: FakeModel;
  /** The app picks a new chat's id itself, so Killpoint knows it even when the answer never came. */
  readonly chatId = randomBytes(4).toString('hex');
  readonly accepted: Accepted[] = [];
  readonly sent: { word: string; text: string; key: string; answered: boolean }[] = [];
  /** Which words this run uses, by the name the script gives them. */
  readonly words: Record<string, string> = {};

  constructor(server: Server, model: FakeModel) {
    this.server = server;
    this.model = model;
  }

  word(kind: Accepted['kind']): string {
    return `kp-${kind}-${randomBytes(3).toString('hex')}`;
  }

  /** The first message of the chat. */
  async newChat(word: string) {
    await this.#post(word, `Please handle ${word}.`, '/api/tasks', (text) => ({ id: this.chatId, prompt: text, cwd: this.server.work, provider: 'ollama', model: this.model.name }));
  }
  /** `lost`: the server's answer never reaches the app (the connection dropped), so nothing counts as accepted yet. */
  async reply(word: string, o: { key?: string; lost?: boolean } = {}) {
    await this.#post(word, `Please handle ${word}.`, `/api/tasks/${this.chatId}/reply`, (text) => ({ text, mode: 'continue' }), o);
  }
  async pick(askWord: string, card: Row) {
    const word = askWord.replace('-ask-', '-pick-');
    await this.#post(word, optionsFor(askWord)[0], `/api/tasks/${this.chatId}/reply`, (text) => ({ text, mode: 'continue', askId: card.id }));
  }

  async #post(word: string, text: string, url: string, body: (text: string) => object, o: { key?: string; lost?: boolean } = {}) {
    const key = o.key ?? randomUUID();
    const entry = { word, text, key, answered: false };
    this.sent.push(entry);
    await this.server.api('POST', url, body(text), { 'idempotency-key': key });
    if (o.lost) return;
    // Only now: a 2xx came back.
    entry.answered = true;
    if (!this.accepted.some((a) => a.word === word)) this.accepted.push({ word, kind: word.split('-')[1] as Accepted['kind'] });
  }

  async cards(): Promise<{ all: Row[]; open: Row[] }> {
    const all = ((await this.server.rows(this.chatId)) ?? []).filter((r) => r.kind === 'ask');
    return { all, open: all.filter((r) => !r.answered && !r.closed) };
  }

  /** Waits until the chat rests: not working, nothing queued, for `quiet` ms on end. */
  async settle(ms = 60_000, quiet = 1500): Promise<{ settled: boolean; busy: boolean; status: string; queue: number }> {
    const end = Date.now() + ms;
    let since = 0;
    for (;;) {
      const t = await this.server.chat(this.chatId);
      const now = { busy: !!t?.busy, status: t?.status ?? 'gone', queue: t?.queue?.length ?? 0 };
      const resting = !now.busy && !now.queue && now.status !== 'working';
      if (!resting) since = 0;
      else if (!since) since = Date.now();
      else if (Date.now() - since >= quiet) return { settled: true, ...now };
      if (Date.now() > end) return { settled: false, ...now };
      await sleep(100);
    }
  }

  /** The chat list on disk knows the chat, in its present state: a later kill cannot lose what came before. */
  async saved() {
    const file = path.join(this.server.data, 'tasks.json');
    await until('the chat to be in tasks.json', () => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(this.chatId));
    // One save per second at most: after 1.3 quiet seconds the last one is out.
    let last = 0;
    let since = Date.now();
    while (Date.now() - since < 1300) {
      const m = fs.statSync(file).mtimeMs;
      if (m !== last) (last = m), (since = Date.now());
      await sleep(50);
    }
  }

  /** The model got this word and (when it holds) has not answered yet. */
  async modelHeard(word: string) {
    await until(`the model to be sent ${word}`, () => {
      if (!this.server.alive) throw new ServerDied('the server died');
      return this.model.heard.has(word);
    });
  }
}
