// One run: play a chat, kill the server at one write, restart it, check the rules.
import fs from 'node:fs';
import path from 'node:path';
import { Person, type Chat } from './chats/chat.ts';
import { FakeModel, type Message } from './model.ts';
import { colour, judge, type Evidence, type Verdict } from './rules.ts';
import { Server, ServerDied, sleep, until, type KillAt } from './server.ts';

export type Write = { n: number; op: string; file: string; label: string; nth: number; at: number; killed?: string };
export type Result = {
  chat: string;
  kill: KillAt | null;
  /** "missed": the server never made that write in this run, so nothing was killed and nothing is judged. */
  outcome: 'green' | 'red' | 'grey' | 'missed';
  verdicts: Verdict[];
  accepted: string[];
  sent: string[];
  diedAt: Write | null;
  /** Writes between the arming and the end (or the kill). */
  writes: number;
  chatAfter: { settled: boolean; busy: boolean; status: string; queue: number } | null;
  ms: number;
};

export const readLines = <T>(file: string): T[] => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T) : []);
export const writesOf = (dir: string) => readLines<Write | { n: null }>(path.join(dir, 'writes.jsonl')).filter((w): w is Write => w.n !== null);

async function configure(server: Server, model: FakeModel) {
  await server.api('POST', '/api/settings', { name: 'Test', onboarded: true, memory: 'off', lang: 'en' });
  await server.api('POST', '/api/providers', { kind: 'ollama', baseUrl: model.url, models: [model.name] });
}

function savedFiles(data: string, chatId: string, when: string): Evidence['files'] {
  return ['tasks.json', `events/${chatId}.jsonl`]
    .filter((f) => fs.existsSync(path.join(data, f)))
    .map((f) => ({ name: `${when}/${f}`, text: fs.readFileSync(path.join(data, f), 'utf8') }));
}

export async function playOnce(chat: Chat, dir: string, kill: KillAt | null): Promise<Result> {
  const started = Date.now();
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} is not empty. Killpoint only writes to a new or empty folder.`);
  fs.mkdirSync(dir, { recursive: true });
  const server = new Server(dir);
  const model = new FakeModel(path.join(dir, 'model.jsonl'));
  const p = new Person(server, model);
  const looks: Evidence['looks'] = [];
  const look = async (when: string) => {
    const { all, open } = await p.cards();
    looks.push({ when, open: open.length, asked: all.length, picked: p.accepted.some((a) => a.kind === 'pick') });
  };
  try {
    await model.start();
    await server.start({ watch: true, ...(kill ? { kill } : {}) });
    await configure(server, model);
    await chat.setup?.(p);
    server.armSwitch();

    try {
      await chat.play(p);
      await p.settle();
      await quietDisk(server);
    } catch (e) {
      if (!(e instanceof ServerDied)) throw e;
    }
    const died = !server.alive;
    if (died && server.signal !== 'SIGKILL') throw new Error(`The server ended by itself (${server.signal}); see ${dir}/server.log`);
    const base = { chat: chat.name, kill, sent: p.sent.map((s) => s.word) };
    const writes = writesOf(dir);
    if (kill && !died) return save(dir, { ...base, outcome: 'missed', verdicts: [], accepted: p.accepted.map((a) => a.word), diedAt: null, writes: writes.length, chatAfter: null, ms: Date.now() - started });

    let files: Evidence['files'] = [];
    if (died) {
      // The restart must not meet a leftover of the killed server, and no answer waits for a release any more.
      await server.kill();
      model.release();
      fs.cpSync(server.data, path.join(dir, 'killed'), { recursive: true, verbatimSymlinks: true });
      files = savedFiles(path.join(dir, 'killed'), p.chatId, 'killed');
      await server.start();
      await chat.retry?.(p);
      const rest = await p.settle();
      if (chat.resume && rest.settled) {
        await look('after the restart');
        await chat.resume(p);
      }
    }
    const rest = await p.settle();
    await look('at the end');
    const rows = await server.rows(p.chatId);
    const session = (await server.chat(p.chatId))?.sessionId;
    // The last save of tasks.json may still wait for its second.
    if (rest.settled) await sleep(1100);
    await server.kill();
    fs.renameSync(server.data, path.join(dir, 'settled'));
    const settled = path.join(dir, 'settled');
    const memoryFile = path.join(settled, 'loop', `${session}.json`);
    const stepsFile = path.join(server.work, 'steps.txt');
    const evidence: Evidence = {
      accepted: p.accepted,
      rows,
      heard: readLines<{ turn: boolean; messages: Message[] }>(model.log).filter((r) => r.turn).map((r) => r.messages),
      memory: session && fs.existsSync(memoryFile) ? (JSON.parse(fs.readFileSync(memoryFile, 'utf8')) as { messages: Message[] }).messages : [],
      rest,
      looks,
      files: [...files, ...savedFiles(settled, p.chatId, 'settled')],
      steps: fs.existsSync(stepsFile) ? fs.readFileSync(stepsFile, 'utf8').split('\n').filter(Boolean) : [],
    };
    const verdicts = judge(evidence);
    fs.writeFileSync(path.join(dir, 'accepted.jsonl'), p.accepted.map((a) => `${JSON.stringify(a)}\n`).join(''));
    fs.writeFileSync(path.join(dir, 'chat.json'), JSON.stringify({ id: p.chatId, rows, looks }, null, 1));
    return save(dir, { ...base, outcome: colour(verdicts), verdicts, accepted: p.accepted.map((a) => a.word), diedAt: died ? (writes.at(-1) ?? null) : null, writes: writes.length, chatAfter: rest, ms: Date.now() - started });
  } finally {
    await server.kill();
    await model.stop();
  }
}

/** The kill switch saw no new write for a while: the turn's late saves are done too. */
async function quietDisk(server: Server) {
  let n = -1;
  let since = Date.now();
  await until('the disk to go quiet', () => {
    if (!server.alive) throw new ServerDied('the server died');
    const now = fs.existsSync(server.writes) ? fs.statSync(server.writes).size : 0;
    if (now !== n) (n = now), (since = Date.now());
    return Date.now() - since > 1300;
  }, 30_000);
}

function save(dir: string, r: Result) {
  fs.writeFileSync(path.join(dir, 'result.json'), `${JSON.stringify(r, null, 2)}\n`);
  return r;
}
