// Loaded ahead of the server with `node --import`. It counts every synchronous change the server makes inside its data
// folder, and can SIGKILL the process just before or just after one of them. The server's own code stays unchanged.
//
//   KP_DATA   the data folder to watch (same as TASKDESK_DATA)
//   KP_LOG    where to list the writes, one JSON line each; must sit outside KP_DATA
//   KP_ARM    start counting once this file exists (writes made while the server starts are not kill points)
//   KP_LABEL  which write to die at, e.g. "rename tasks.json"; together with KP_NTH
//   KP_NTH    which occurrence of that label (1 = the first)
//   KP_AT     or: die at write number N, whatever file it is
//   KP_WHEN   "before" or "after" that write
import fs from 'node:fs';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { isMainThread } from 'node:worker_threads';

/** The same file gets the same name in every run: ids, process numbers and dates are replaced. */
export function stableName(file) {
  return file
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
    .replace(/\.\d+(?=\.tmp\b)/g, '.<pid>')
    .replace(/\d{4}-\d{2}-\d{2}/g, '<date>')
    .replace(/(?<![0-9a-z])[0-9a-f]{8,}(?![0-9a-z])/g, '<id>');
}

// Worker threads load this file too; only the server itself is counted.
if (process.env.KP_DATA && process.env.KP_LOG && isMainThread) install();

function install() {
  const root = path.resolve(process.env.KP_DATA);
  const log = process.env.KP_LOG;
  const arm = process.env.KP_ARM;
  const at = Number(process.env.KP_AT ?? 0);
  const label = process.env.KP_LABEL ?? '';
  const nth = Number(process.env.KP_NTH ?? 1);
  const when = process.env.KP_WHEN ?? 'after';

  const raw = { ...fs };
  const names = new Map(); // open file number -> path
  const seen = new Map(); // label -> how often it was written
  let n = 0;
  let depth = 0; // appendFileSync calls writeFileSync inside: count it once
  let armed = !arm;

  const nameOf = (p) => (typeof p === 'number' ? names.get(p) : p instanceof URL ? p.pathname : typeof p === 'string' ? p : undefined);
  const mine = (p) => typeof p === 'string' && path.resolve(p).startsWith(root + path.sep);
  const die = () => process.kill(process.pid, 'SIGKILL');

  function step(op, target, call) {
    const file = nameOf(target);
    if (depth === 0 && !armed && raw.existsSync(arm)) armed = true;
    const counted = armed && depth === 0 && mine(file);
    if (!counted) {
      depth++;
      try {
        return call();
      } finally {
        depth--;
      }
    }
    n++;
    const rel = stableName(path.relative(root, path.resolve(file)));
    const name = `${op} ${rel}`;
    const k = (seen.get(name) ?? 0) + 1;
    seen.set(name, k);
    const hit = label ? name === label && k === nth : n === at;
    depth++;
    try {
      raw.appendFileSync.call(fs, log, `${JSON.stringify({ n, op, file: rel, label: name, nth: k, at: Date.now(), ...(hit ? { killed: when } : {}) })}\n`);
      if (hit && when === 'before') die();
      const result = call();
      if (hit && when === 'after') die();
      return result;
    } finally {
      depth--;
    }
  }

  fs.openSync = (p, ...a) => {
    const fd = raw.openSync.call(fs, p, ...a);
    const file = nameOf(p);
    if (mine(file)) names.set(fd, file);
    else names.delete(fd);
    return fd;
  };
  fs.appendFileSync = (p, ...a) => step('append', p, () => raw.appendFileSync.call(fs, p, ...a));
  fs.writeFileSync = (p, ...a) => step('write', p, () => raw.writeFileSync.call(fs, p, ...a));
  fs.writeSync = (fd, ...a) => step('write', fd, () => raw.writeSync.call(fs, fd, ...a));
  fs.truncateSync = (p, ...a) => step('truncate', p, () => raw.truncateSync.call(fs, p, ...a));
  fs.copyFileSync = (from, to, ...a) => step('copy', to, () => raw.copyFileSync.call(fs, from, to, ...a));
  fs.renameSync = (from, to) => step('rename', to, () => raw.renameSync.call(fs, from, to));
  // Deleting a file that is not there changes nothing: no kill point.
  fs.unlinkSync = (p) => (raw.existsSync(p) ? step('delete', p, () => raw.unlinkSync.call(fs, p)) : raw.unlinkSync.call(fs, p));
  fs.rmSync = (p, ...a) => (raw.existsSync(p) ? step('delete', p, () => raw.rmSync.call(fs, p, ...a)) : raw.rmSync.call(fs, p, ...a));

  // Asynchronous writes are listed but are no kill points: the file changes at a moment this process does not choose.
  for (const op of ['writeFile', 'appendFile', 'rename']) {
    const real = fs.promises[op];
    fs.promises[op] = (p, ...a) => {
      const file = nameOf(op === 'rename' ? a[0] : p);
      if (armed && mine(file)) raw.appendFileSync.call(fs, log, `${JSON.stringify({ n: null, op: `async ${op}`, file: stableName(path.relative(root, path.resolve(file))), at: Date.now() })}\n`);
      return real.call(fs.promises, p, ...a);
    };
  }
  syncBuiltinESMExports();
}
