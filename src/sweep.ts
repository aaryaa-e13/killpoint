// npm run sweep -- --jobs 4                     every chat, every write, killed before and after
// npm run sweep -- --chats new,reply --name try
//
// 1. Play each chat without a kill: it must pass every rule, and its list of writes gives the kill points.
// 2. Kill at every write, once just before and once just after it, each in a fresh server.
// 3. Play every failure three more times. It counts only if the same rule fails every time.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { positiveInteger } from './args.ts';
import { CHATS } from './chats/index.ts';
import type { Chat } from './chats/chat.ts';
import { playOnce, writesOf, type Result, type Write } from './play.ts';
import type { Cell, Summary } from './results.ts';
import { colour, RULES, type Verdict } from './rules.ts';
import { DREAMSHIFT } from './server.ts';

const RERUNS = 3;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a: string[]) => execFileSync('git', ['-C', DREAMSHIFT, ...a], { encoding: 'utf8' }).trim();
const failed = (r: Result) => r.verdicts.filter((v) => v.verdict === 'fail').map((v) => v.rule);

async function pool<T>(items: T[], jobs: number, work: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

function rowsIn(dir: string): Cell['rows'] {
  const file = path.join(dir, 'chat.json');
  if (!fs.existsSync(file)) return null;
  const { rows } = JSON.parse(fs.readFileSync(file, 'utf8')) as { rows: { kind: string; by?: string; text?: string; question?: string; summary?: string; answered?: boolean }[] | null };
  return rows?.filter((r) => ['user', 'assistant', 'ask', 'done', 'tool', 'status', 'error'].includes(r.kind)).map((r) => ({ kind: r.kind, ...(r.by ? { by: r.by } : {}), text: r.text || r.question || r.summary || '' })) ?? null;
}

async function main() {
  const { values: o } = parseArgs({ options: { jobs: { type: 'string', default: '4' }, chats: { type: 'string' }, name: { type: 'string', default: new Date().toISOString().slice(0, 16).replace(/[-:]/g, '') } } });
  const jobs = positiveInteger('--jobs', o.jobs);
  const chats = o.chats ? o.chats.split(',').map((n) => CHATS.find((c) => c.name === n) ?? die(`No chat "${n}"`)) : CHATS;
  const out = path.join(ROOT, 'runs', o.name);
  if (fs.existsSync(out)) die(`${out} exists already. Give this sweep another --name.`);
  fs.mkdirSync(out, { recursive: true });
  const startedAt = new Date().toISOString();
  const commit = git('rev-parse', 'HEAD');
  let kills = 0;

  const play = async (chat: Chat, dir: string, kill: Parameters<typeof playOnce>[2]) => {
    const r = await playOnce(chat, dir, kill);
    if (r.diedAt) kills++;
    return r;
  };

  const plans: { chat: Chat; writes: Write[]; baseline: Verdict[] }[] = [];
  await pool(chats, jobs, async (chat) => {
    const dir = path.join(out, chat.name, 'no-kill');
    const r = await play(chat, dir, null);
    if (r.outcome !== 'green') die(`"${chat.title}" fails without a kill, so a red cell would prove nothing. See ${dir}/result.json`);
    plans.push({ chat, writes: writesOf(dir), baseline: r.verdicts });
  });
  plans.sort((a, b) => chats.indexOf(a.chat) - chats.indexOf(b.chat));

  const cells: Cell[] = [];
  const todo = plans.flatMap(({ chat, writes }) => writes.flatMap((w) => (['before', 'after'] as const).map((when) => ({ chat, w, when }))));
  console.log(`${todo.length} kill points in ${chats.length} chats, ${jobs} at a time, Dreamshift ${commit.slice(0, 7)}`);
  let done = 0;
  await pool(todo, jobs, async ({ chat, w, when }) => {
    const dir = path.join(out, chat.name, `${w.n}-${when}`);
    const kill = { label: w.label, nth: w.nth, when };
    const base = { chat: chat.name, n: w.n, label: w.label, nth: w.nth, when };
    let cell: Cell;
    try {
      const r = await play(chat, dir, kill);
      cell = { ...base, outcome: r.outcome, broken: failed(r), verdicts: r.verdicts, sent: r.sent, accepted: r.accepted, rows: rowsIn(dir), reruns: [] };
      if (cell.broken.length) {
        for (let i = 1; i <= RERUNS; i++) cell.reruns.push(failed(await play(chat, path.join(dir, `again-${i}`), kill)));
        const always = cell.broken.filter((rule) => cell.reruns.every((again) => again.includes(rule)));
        cell.broken = always;
        cell.outcome = always.length ? colour(r.verdicts.filter((v) => always.includes(v.rule))) : 'unsteady';
      }
    } catch (e) {
      cell = { ...base, outcome: 'error', broken: [], verdicts: [], sent: [], accepted: [], rows: null, reruns: [], error: String((e as Error).message ?? e) };
    }
    cells.push(cell);
    done++;
    if (cell.outcome !== 'green') console.log(`${String(done).padStart(4)}/${todo.length}  ${cell.outcome.toUpperCase().padEnd(8)} ${chat.name} ${when} write ${w.n} (${w.label} #${w.nth})  ${cell.broken.length ? `rules ${cell.broken.join(', ')}` : (cell.error ?? '')}`);
  });
  const order = new Map(todo.map((t, i) => [`${t.chat.name} ${t.w.n} ${t.when}`, i]));
  cells.sort((a, b) => order.get(`${a.chat} ${a.n} ${a.when}`)! - order.get(`${b.chat} ${b.n} ${b.when}`)!);

  if (git('rev-parse', 'HEAD') !== commit) die('Dreamshift was updated during the sweep: the results mix two versions.');
  const summary: Summary = {
    name: o.name,
    startedAt,
    finishedAt: new Date().toISOString(),
    dreamshift: { commit, date: git('log', '-1', '--format=%cI') },
    node: process.version,
    jobs,
    kills,
    rules: RULES.map(({ id, title, broken }) => ({ id, title, broken })),
    chats: plans.map(({ chat, writes, baseline }) => ({ name: chat.name, title: chat.title, about: chat.about, baseline, writes: writes.map(({ n, label, nth }) => ({ n, label, nth })) })),
    cells,
  };
  fs.writeFileSync(path.join(out, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);

  console.log(`\n${kills} kills`);
  for (const { chat } of plans) {
    const mine = cells.filter((c) => c.chat === chat.name);
    const count = (k: Cell['outcome']) => mine.filter((c) => c.outcome === k).length;
    console.log(`  ${chat.title.padEnd(20)} ${(['green', 'red', 'grey', 'unsteady', 'missed', 'error'] as const).map((k) => `${k} ${count(k)}`).join('   ')}`);
  }
  console.log(`\nruns/${o.name}/summary.json`);
}

function die(text: string): never {
  console.error(text);
  process.exit(2);
}

await main();
