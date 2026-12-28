// A fake model that speaks Ollama's native chat API, so Dreamshift's own agent loop runs for free and always answers the
// same way. Every message Killpoint sends carries one unique word, "kp-<what to do>-<id>":
//
//   kp-say-…   answer it
//   kp-ask-…   put a question card up
//   kp-pick-…  the option the person picked: answer it
//   kp-tool-…  run a command that adds one line to steps.txt, then answer
//
// The model keeps no memory of its own. Like a real one it decides from the conversation it is sent, so after a restart
// it looks at what is already done and goes on from there.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Call = { id?: string; function: { name: string; arguments: unknown } };
export type Message = { role: 'system' | 'user' | 'assistant' | 'tool'; content?: string | null; tool_calls?: Call[]; tool_call_id?: string };
type Request = { messages: Message[]; tools?: { function: { name: string } }[] };
export type Reply = { text?: string; call?: { name: string; args: Record<string, unknown> } };

export const WORD = /\bkp-(say|ask|pick|tool)-[a-z0-9]+\b/g;
export const wordsIn = (text: string | null | undefined): string[] => [...new Set((text ?? '').match(WORD) ?? [])];
export const answerTo = (word: string) => `Answer to ${word}`;
/** No word in it: Dreamshift repeats the question in its notes, and that must not look like the message coming twice. */
export const QUESTION = 'Which fruit should I use?';
export const optionsFor = (word: string) => ['Apple', 'Pear'].map((fruit) => `${fruit} ${word.replace('-ask-', '-pick-')}`);

const INTERRUPTED = /No result: the turn was interrupted/;
const argsText = (c: Call) => (typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments ?? {}));

/** What the model says next. Pure: the same conversation always gets the same reply. */
export function decide(req: Request): Reply {
  const tool = (name: string) => req.tools?.map((t) => t.function.name).find((n) => n === name || n.endsWith(`__${name}`)) ?? name;
  const messages = req.messages.filter((m) => m.role !== 'system');

  // Side calls have no tools: the orchestrator decides whether a stop needs the person, the rest are titles and briefs.
  if (!req.tools?.length) {
    const system = (req.messages.find((m) => m.role === 'system')?.content ?? '').toLowerCase();
    if (/orchestrator|escalate/.test(system)) return { text: JSON.stringify({ action: 'escalate', reason: 'The person decides.' }) };
    return { text: 'Crash test chat' };
  }

  const results = new Map(messages.filter((m) => m.role === 'tool').map((m) => [m.tool_call_id, m.content ?? '']));
  const calls = messages.flatMap((m) => m.tool_calls ?? []);
  const said = messages.filter((m) => m.role === 'assistant').map((m) => m.content ?? '').join('\n');
  const callFor = (name: string, word: string) => calls.findLast((c) => c.function.name === tool(name) && argsText(c).includes(word));
  const worked = (c: Call | undefined) => !!c && results.has(c.id) && !/^Error|not asked yet|no card was shown|not reported yet/i.test(results.get(c.id)!) && !INTERRUPTED.test(results.get(c.id)!);
  const lastUser = messages.findLast((m) => m.role === 'user')?.content ?? '';

  // Words of the person, oldest first. An option's word shows in the question too: only user messages count.
  const words = [...new Set(messages.filter((m) => m.role === 'user').flatMap((m) => wordsIn(m.content)))];
  for (const word of words) {
    const kind = word.split('-')[1];
    if (kind === 'ask') {
      const pick = word.replace('-ask-', '-pick-');
      const ask = callFor('ask_user', pick);
      // Asked, or the pick came, or Dreamshift's restart note says the card still stands: nothing more to do for it.
      if (worked(ask) || words.includes(pick) || lastUser.includes(QUESTION)) continue;
      return { text: 'I have a question.', call: { name: tool('ask_user'), args: { question: QUESTION, context: 'Pick one.', options: optionsFor(word).map((label) => ({ label })) } } };
    }
    if (said.includes(answerTo(word))) {
      if (worked(callFor('report_done', word))) continue;
      return { call: { name: tool('report_done'), args: { summary: `Done with ${word}` } } };
    }
    if (kind === 'tool') {
      const run = callFor('Bash', word);
      // Cut off in the middle of the command: look whether the line is there before running it again.
      if (!run) return { call: { name: tool('Bash'), args: { command: `echo ${word} >> steps.txt`, description: 'Add one line' } } };
      if (!worked(run)) return { call: { name: tool('Bash'), args: { command: `grep -q ${word} steps.txt 2>/dev/null || echo ${word} >> steps.txt`, description: 'Add the line if it is missing' } } };
    }
    return { text: answerTo(word), call: { name: tool('report_done'), args: { summary: `Done with ${word}` } } };
  }
  // Right after its own tool call the model just stops; a restart note gets one plain line.
  return messages.at(-1)?.role === 'tool' ? { text: '' } : { text: 'Nothing is left to do.' };
}

export class FakeModel {
  readonly name = 'killpoint-model';
  readonly log: string;
  url = '';
  #held = new Set<() => void>();
  #open = true;
  #calls = 0;
  /** Words the model has been sent in a turn so far. */
  readonly heard = new Set<string>();
  #server = http.createServer((req, res) => void this.#handle(req, res).catch((e) => res.destroy(e as Error)));

  constructor(log: string) {
    this.log = log;
  }

  async start() {
    await new Promise<void>((r) => this.#server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** From now on turns get no answer until release(): the chat stays busy exactly as long as a test needs. */
  hold() {
    this.#open = false;
  }
  /** Lets every held answer go. */
  release() {
    this.#open = true;
    for (const go of this.#held) go();
    this.#held.clear();
  }

  async stop() {
    this.release();
    this.#server.closeAllConnections();
    await new Promise<void>((r) => this.#server.close(() => r()));
  }

  async #handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = req.url ?? '';
    const json = (v: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    if (url.startsWith('/api/tags')) return json({ models: [{ name: this.name }] });
    if (url.startsWith('/v1/models')) return json({ data: [{ id: this.name }] });
    let body = '';
    for await (const part of req) body += part;
    if (url.startsWith('/api/show')) return json({ parameters: 'num_ctx 128000', model_info: { 'general.context_length': 128000 } });
    if (!url.startsWith('/api/chat') && !url.startsWith('/v1/chat/completions')) return void res.writeHead(404).end();

    const parsed = JSON.parse(body) as Request;
    const turn = !!parsed.tools?.length;
    const messages = parsed.messages.filter((m) => m.role !== 'system');
    fs.appendFileSync(this.log, `${JSON.stringify({ at: Date.now(), turn, messages })}\n`);
    const words = messages.filter((m) => m.role === 'user').flatMap((m) => wordsIn(m.content));
    if (turn) for (const w of words) this.heard.add(w);
    const reply = decide(parsed);
    if (turn && !this.#open) await new Promise<void>((r) => this.#held.add(r));

    if (url.startsWith('/v1/')) return json({ choices: [{ message: { role: 'assistant', content: reply.text ?? '' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    const line = (o: object) => res.write(`${JSON.stringify({ model: this.name, ...o })}\n`);
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    if (reply.text) line({ message: { role: 'assistant', content: reply.text }, done: false });
    if (reply.call) line({ message: { role: 'assistant', content: '', tool_calls: [{ id: `call_${++this.#calls}_${Date.now().toString(36)}`, function: { name: reply.call.name, arguments: reply.call.args } }] }, done: false });
    line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 10 });
    res.end();
  }
}
