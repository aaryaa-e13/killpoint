import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stableName } from '../src/killswitch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
function run(env: Record<string, string> = {}) {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-test-'));
  const data = path.join(top, 'data');
  fs.mkdirSync(data);
  const log = path.join(top, 'writes.jsonl');
  const r = spawnSync(process.execPath, ['--import', path.join(here, '../src/killswitch.mjs'), path.join(here, 'standin.mjs')], { env: { PATH: process.env.PATH, KP_DATA: data, KP_LOG: log, KP_ARM: path.join(top, 'arm'), ...env } });
  const writes = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { n: number; label: string; nth: number });
  const read = (f: string) => (fs.existsSync(path.join(data, f)) ? fs.readFileSync(path.join(data, f), 'utf8') : null);
  const out = { signal: r.signal, status: r.status, writes: writes.map((w) => `${w.n} ${w.label} #${w.nth}`), chat: read('chat.jsonl'), list: read('tasks.json') };
  fs.rmSync(top, { recursive: true });
  return out;
}

test('lists every write in the data folder once, from the arming on', () => {
  const r = run();
  assert.equal(r.status, 0);
  assert.deepEqual(r.writes, ['1 append chat.jsonl #1', '2 write tasks.json.tmp #1', '3 rename tasks.json #1', '4 append chat.jsonl #2']);
});

test('before: that write never happens', () => {
  const r = run({ KP_AT: '3', KP_WHEN: 'before' });
  assert.equal(r.signal, 'SIGKILL');
  assert.equal(r.list, null);
  assert.equal(r.chat, '{"a":1}\n');
});

test('after: that write is the last thing that happens', () => {
  const r = run({ KP_AT: '3', KP_WHEN: 'after' });
  assert.equal(r.signal, 'SIGKILL');
  assert.equal(r.list, '[1]');
  assert.equal(r.chat, '{"a":1}\n');
});

test('finds a write by its file, whatever its number', () => {
  const r = run({ KP_LABEL: 'append chat.jsonl', KP_NTH: '2', KP_WHEN: 'after' });
  assert.equal(r.signal, 'SIGKILL');
  assert.equal(r.chat, '{"a":1}\n{"b":2}\n');
});

test('the same file has the same name in every run', () => {
  assert.equal(stableName('events/1a2b3c4d.jsonl'), 'events/<id>.jsonl');
  assert.equal(stableName('loop/loop-cc371e78-0e3a-4a83-b308-b079798fb799.json.4242.tmp'), 'loop/loop-<id>.json.<pid>.tmp');
  assert.equal(stableName('tasks.json'), 'tasks.json');
});
