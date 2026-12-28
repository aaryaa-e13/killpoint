import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (file: string, ...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'src', file), ...args], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, DREAMSHIFT_DIR: path.join(os.tmpdir(), 'no-dreamshift-here') } });

for (const jobs of ['0', 'abc', '-1', '1.5', '']) {
  test(`a sweep refuses --jobs "${jobs}" before it starts`, () => {
    const name = `args-test-${process.pid}`;
    const r = run('sweep.ts', `--jobs=${jobs}`, '--name', name);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--jobs needs a whole number/);
    assert.equal(fs.existsSync(path.join(ROOT, 'runs', name)), false);
  });
}

test('--at and --nth take only whole numbers, so they cannot name another folder', () => {
  assert.match(run('run.ts', '--at', '../../..').stderr, /--at needs a whole number/);
  assert.match(run('run.ts', '--label', 'rename tasks.json', '--nth', '../../..').stderr, /--nth needs a whole number/);
});

test('--out never touches a folder that already holds something', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'killpoint-out-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep me');
  const r = run('run.ts', '--out', dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /is not empty/);
  assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
  assert.equal(fs.readFileSync(path.join(dir, 'mine.txt'), 'utf8'), 'keep me');
});

test('an empty --out is refused and deletes nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'killpoint-out-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep me');
  for (const out of ['', ' ']) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'src/run.ts'), `--out=${out}`], { encoding: 'utf8', timeout: 20_000, cwd: dir });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /--out needs a folder name/);
    assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
  }
});
