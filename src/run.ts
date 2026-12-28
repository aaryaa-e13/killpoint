// npm run once -- --chat new                              play it without a kill
// npm run once -- --chat new --at 12 --when before        kill at write 12
// npm run once -- --chat new --label "rename tasks.json" --nth 1 --when before
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { positiveInteger } from './args.ts';
import { CHATS } from './chats/index.ts';
import { playOnce, writesOf } from './play.ts';
import { RULES } from './rules.ts';
import type { KillAt } from './server.ts';

const { values: o } = parseArgs({ options: { chat: { type: 'string', default: 'new' }, at: { type: 'string' }, label: { type: 'string' }, nth: { type: 'string', default: '1' }, when: { type: 'string', default: 'before' }, out: { type: 'string' } } });
const chat = CHATS.find((c) => c.name === o.chat);
if (!chat) throw new Error(`No chat "${o.chat}". There are: ${CHATS.map((c) => c.name).join(', ')}`);
if (o.when !== 'before' && o.when !== 'after') throw new Error('--when is "before" or "after"');
const kill: KillAt | null = o.label ? { label: o.label, nth: positiveInteger('--nth', o.nth), when: o.when } : o.at !== undefined ? { at: positiveInteger('--at', o.at), when: o.when } : null;

const runs = path.join(path.dirname(fileURLToPath(import.meta.url)), '../runs');
if (o.out !== undefined && !o.out.trim()) throw new Error('--out needs a folder name');
const dir = path.resolve(o.out ?? path.join(runs, 'once', chat.name, kill ? `${'at' in kill ? kill.at : `${kill.label.replace(/\W+/g, '_')}_${kill.nth}`}-${kill.when}` : 'no-kill'));
// Its own folder under runs/once is replaced on every run. A folder given with --out is never emptied.
if (o.out === undefined) fs.rmSync(dir, { recursive: true, force: true });
const r = await playOnce(chat, dir, kill);

if (!kill) for (const w of writesOf(dir)) console.log(`${String(w.n).padStart(4)}  ${w.label}  #${w.nth}`);
console.log(`\n${chat.title}: ${kill ? (r.diedAt ? `killed ${o.when} write ${r.diedAt.n} (${r.diedAt.label} #${r.diedAt.nth})` : 'that write never came, nothing was killed') : 'no kill'}`);
for (const v of r.verdicts) console.log(`  ${{ pass: 'ok  ', fail: 'FAIL', skip: '-   ' }[v.verdict]} ${v.rule}. ${RULES[v.rule - 1].title}: ${v.reason}`);
console.log(`${r.outcome.toUpperCase()}  ${(r.ms / 1000).toFixed(1)} s  ${path.relative(process.cwd(), dir)}`);
process.exitCode = r.outcome === 'green' ? 0 : 1;
