// Starts, kills and restarts a throwaway Dreamshift: its own home, its own data folder, its own port, nothing sent out.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const KILLSWITCH = path.join(HERE, 'killswitch.mjs');
/** Dreamshift's checkout: next to Killpoint unless DREAMSHIFT_DIR says otherwise. */
export const DREAMSHIFT = path.resolve(process.env.DREAMSHIFT_DIR ?? path.join(HERE, '../../dreamshift'));

export type KillAt = { label: string; nth: number; when: 'before' | 'after' } | { at: number; when: 'before' | 'after' };

/** The server stopped answering because it is dead: the message got no answer. */
export class ServerDied extends Error {}

export type Row = { id: string; at: number; kind: string; text?: string; by?: string; question?: string; answered?: boolean; closed?: boolean; queued?: boolean; hidden?: unknown; options?: { label: string }[]; summary?: string; [k: string]: unknown };
export type Chat = { id: string; busy: boolean; status: string; pending: string | null; queue?: unknown[]; sessionId?: string | null };

// Ports are handed out in order from below the range the system uses for outgoing connections, and never twice: with
// several servers at once, two that ask the system for "any free port" sometimes get the same one.
let nextPort = 20_000 + Math.floor(Math.random() * 10_000);
export async function freePort(): Promise<number> {
  for (;;) {
    const port = nextPort++;
    const free = await new Promise<boolean>((resolve) => {
      const s = net.createServer();
      s.on('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
    });
    if (free) return port;
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function until<T>(what: string, fn: () => Promise<T | false | null | undefined> | T | false | null | undefined, ms = 15_000, every = 40): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out after ${ms} ms waiting for ${what}`);
    await sleep(every);
  }
}

/** Only what the server needs: none of the caller's own TASKDESK_/DREAMSHIFT_ settings, keys or proxies get in. */
function cleanEnv(dir: string, port: number): Record<string, string> {
  const keep: Record<string, string> = {};
  for (const k of ['PATH', 'LANG', 'LC_ALL', 'TERM', 'USER', 'LOGNAME', 'SHELL']) if (process.env[k]) keep[k] = process.env[k]!;
  // Every switch that reaches for the network or another app is off, as in Dreamshift's own scripts/chat-e2e.mjs.
  const off = ['BROWSER', 'PUSH_RELAY', 'RETRO', 'CARE_REPAIR', 'RELOGIN', 'WHATSAPP', 'TELEGRAM', 'SLACK', 'DISCORD', 'EMAIL', 'INBOX_SYNC', 'VERSION_CHECK', 'REPORT_URL', 'HEAVY_SLOTS', 'RELAY'];
  return {
    ...keep,
    HOME: path.join(dir, 'home'),
    TMPDIR: path.join(dir, 'tmp'),
    TASKDESK_DATA: path.join(dir, 'data'),
    TASKDESK_PORT: String(port),
    TASKDESK_OWN_LOOP: '1',
    TASKDESK_LOOP_CONTEXT: '128000',
    TASKDESK_CLAUDE: path.join(dir, 'no-claude'),
    TASKDESK_MOBILE: '0',
    ...Object.fromEntries(off.map((k) => [`TASKDESK_${k}`, 'off'])),
  };
}

export class Server {
  readonly dir: string;
  readonly data: string;
  readonly work: string;
  readonly writes: string;
  readonly arm: string;
  #child: ChildProcess | null = null;
  #dead: Promise<void> = Promise.resolve();
  #port = 0;

  constructor(dir: string) {
    this.dir = dir;
    this.data = path.join(dir, 'data');
    this.work = path.join(dir, 'work');
    this.writes = path.join(dir, 'writes.jsonl');
    this.arm = path.join(dir, 'arm');
    for (const d of ['home', 'tmp', 'data', 'work']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  }

  get alive() {
    return !!this.#child && this.#child.exitCode === null && this.#child.signalCode === null;
  }
  /** How the last process ended ("SIGKILL" when the kill switch fired). */
  get signal() {
    return this.#child?.signalCode ?? null;
  }

  /** `kill`: where the kill switch fires. `watch`: load the switch at all (the restart after a kill runs without it). */
  async start(o: { watch?: boolean; kill?: KillAt } = {}) {
    if (this.alive) throw new Error('The server already runs');
    if (!fs.existsSync(path.join(DREAMSHIFT, 'server/index.ts'))) throw new Error(`No Dreamshift checkout at ${DREAMSHIFT}. Clone it there or set DREAMSHIFT_DIR.`);
    this.#port = await freePort();
    const env = cleanEnv(this.dir, this.#port);
    if (o.watch) {
      Object.assign(env, { KP_DATA: this.data, KP_LOG: this.writes, KP_ARM: this.arm });
      if (o.kill) {
        env.KP_WHEN = o.kill.when;
        if ('label' in o.kill) Object.assign(env, { KP_LABEL: o.kill.label, KP_NTH: String(o.kill.nth) });
        else env.KP_AT = String(o.kill.at);
      }
    }
    const log = fs.openSync(path.join(this.dir, 'server.log'), 'a');
    // Its own process group: whatever the server started goes down with it, as when a machine loses power.
    const child = spawn(process.execPath, [...(o.watch ? ['--import', KILLSWITCH] : []), path.join(DREAMSHIFT, 'server/index.ts')], { cwd: DREAMSHIFT, env, detached: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    this.#child = child;
    this.#dead = new Promise((r) => child.once('exit', () => r()));
    await until('the server to answer', async () => {
      if (!this.alive) throw new Error(`The server ended while it started; see ${this.dir}/server.log`);
      return this.api('GET', '/api/settings').then(() => true, () => false);
    }, 60_000, 60);
  }

  /** One API call. Throws ServerDied when no answer came because the process is gone. */
  async api<T = unknown>(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    let res: Response;
    let text: string;
    try {
      res = await fetch(`http://127.0.0.1:${this.#port}${url}`, {
        method,
        headers: { 'x-taskdesk': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      text = await res.text();
    } catch (e) {
      await Promise.race([this.#dead, sleep(500)]);
      if (!this.alive) throw new ServerDied(`${method} ${url}: the server died`);
      throw e;
    }
    if (!res.ok) throw Object.assign(new Error(`${method} ${url}: ${res.status} ${text.slice(0, 300)}`), { status: res.status });
    return JSON.parse(text) as T;
  }

  /** The chat as the app gets it, or null when the server does not know it. */
  async chat(id: string): Promise<Chat | null> {
    return this.api<Chat>('GET', `/api/tasks/${id}`).catch((e) => {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    });
  }
  async rows(id: string): Promise<Row[] | null> {
    try {
      const v = await this.api<Row[] | { events: Row[] }>('GET', `/api/tasks/${id}/events`);
      return Array.isArray(v) ? v : v.events;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  /** From here on writes are counted. */
  armSwitch() {
    fs.writeFileSync(this.arm, '');
  }

  async kill() {
    const pid = this.#child?.pid;
    if (!pid) return;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      /* the group is gone already */
    }
    await this.#dead;
  }
}
