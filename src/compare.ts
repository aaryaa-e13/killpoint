// npm run compare -- runs/one/summary.json runs/two/summary.json
// Do two sweeps agree? Cells are matched by chat, file and before/after, not by write number.
import fs from 'node:fs';
import type { Cell, Summary } from './results.ts';

const [a, b] = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as Summary);
const key = (c: Cell) => `${c.chat} | ${c.when} ${c.label} #${c.nth}`;
const said = (c: Cell | undefined) => (c ? `${c.outcome}${c.broken.length ? ` (rules ${c.broken.join(', ')})` : ''}` : 'no such write');
const inB = new Map(b.cells.map((c) => [key(c), c]));
const keys = [...new Set([...a.cells.map(key), ...inB.keys()])];
const inA = new Map(a.cells.map((c) => [key(c), c]));
const colourOf = (c: Cell | undefined) => c?.outcome ?? 'none';
const differ = keys.filter((k) => colourOf(inA.get(k)) !== colourOf(inB.get(k)));
for (const k of differ) console.log(`${k}\n    ${a.name}: ${said(inA.get(k))}\n    ${b.name}: ${said(inB.get(k))}`);
const reds = (s: Summary) => s.cells.filter((c) => c.outcome === 'red').length;
console.log(`\n${keys.length - differ.length} of ${keys.length} kill points have the same colour. Red: ${reds(a)} and ${reds(b)}.`);
process.exitCode = differ.length ? 1 : 0;
