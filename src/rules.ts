// The eight rules. Each one looks at what one run left behind and says whether the kill did damage. They are plain
// functions: no server, no files, no clock, so test/rules.test.ts can show each rule a good and a broken example.
//
// Two words matter everywhere:
//   accepted   the server answered the message with a 2xx code. From then on it is the server's job not to lose it.
//              A message that got no answer may be kept or lost, and both are fine.
//   settled    the server was restarted after the kill and the chat came to rest (or 60 seconds passed).

/** A message or a picked option the server said OK to. `word` is in no other message. */
export type Accepted = { word: string; kind: 'say' | 'ask' | 'pick' | 'tool' };
/** One row of the chat as the app shows it. */
export type ChatRow = { id?: string; kind: string; by?: string; text?: string; question?: string; answered?: boolean; closed?: boolean; hidden?: unknown };
export type AgentMessage = { role: string; content?: string | null };

export type Evidence = {
  accepted: Accepted[];
  /** The chat's rows after settling, from the server; null when the server does not know the chat any more. */
  rows: ChatRow[] | null;
  /** Every request the fake model got in a turn: the messages of each. */
  heard: AgentMessage[][];
  /** The agent's memory after settling (loop/<session id>.json). */
  memory: AgentMessage[];
  /** Did the chat come to rest, and what was it doing at the end? */
  rest: { settled: boolean; busy: boolean; status: string; queue: number };
  /** The question cards at each moment Killpoint looked: once settled after the restart, and at the end. `picked`: an
   *  answer had been accepted by then. */
  looks: { when: string; open: number; asked: number; picked: boolean }[];
  /** Saved files as text, by name: tasks.json and the chat's .jsonl, right after the kill and after settling. */
  files: { name: string; text: string }[];
  /** The lines of the file the tool step adds to. */
  steps: string[];
};

export type Verdict = { rule: number; verdict: 'pass' | 'fail' | 'skip'; reason: string };
export type Rule = { id: number; title: string; broken: 'bug' | 'question'; check: (e: Evidence) => Omit<Verdict, 'rule'> };

const pass = (reason: string) => ({ verdict: 'pass' as const, reason });
const fail = (reason: string) => ({ verdict: 'fail' as const, reason });
const skip = (reason: string) => ({ verdict: 'skip' as const, reason });
const has = (text: string | null | undefined, word: string) => (text ?? '').includes(word);
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/** 1. An accepted message is in its chat exactly once. */
export function acceptedIsInChatOnce(e: Evidence) {
  if (!e.accepted.length) return skip('The server accepted nothing before it died.');
  if (!e.rows) return fail(`The chat is gone. The server had accepted ${e.accepted[0].word} and no longer knows the chat.`);
  // The restart note repeats waiting messages for the agent; only the person's own rows count.
  const mine = e.rows.filter((r) => r.kind === 'user' && r.by === 'person' && !r.hidden);
  for (const { word } of e.accepted) {
    const n = mine.filter((r) => has(r.text, word)).length;
    if (n === 0) return fail(`${word} was accepted but is not in the chat.`);
    if (n > 1) return fail(`${word} is in the chat ${times(n)}.`);
  }
  return pass('Every accepted message is in the chat once.');
}

/** 2. The agent receives every accepted message. */
export function agentHearsAccepted(e: Evidence) {
  if (!e.accepted.length) return skip('The server accepted nothing before it died.');
  for (const { word } of e.accepted) {
    const heard = e.heard.some((messages) => messages.some((m) => m.role === 'user' && has(m.content, word)));
    if (!heard) return fail(`${word} was accepted but never reached the agent.`);
  }
  return pass('The agent received every accepted message.');
}

/** 3. The agent receives it only once. A request repeats the whole conversation, so the count comes from the agent's
 *  memory, where a message that was handed over twice stands twice. */
export function agentHearsOnce(e: Evidence) {
  if (!e.accepted.length) return skip('The server accepted nothing before it died.');
  if (!e.memory.length) return skip('The agent has no saved memory for this chat.');
  for (const { word } of e.accepted) {
    const n = e.memory.filter((m) => m.role === 'user' && has(m.content, word)).length;
    if (n > 1) return fail(`The agent was handed ${word} ${times(n)}.`);
  }
  return pass('No message was handed to the agent twice.');
}

/** 4. An open question stays open, once; an answered one is not asked again. */
export function questionStaysOnce(e: Evidence) {
  const seen = e.looks.filter((l) => l.asked > 0);
  if (!seen.length) return skip('The agent asked nothing that survived in the chat.');
  for (const l of seen) {
    if (l.picked && l.open > 0) return fail(`${l.when}: the question was answered, but a card is open again.`);
    if (!l.picked && l.open === 0) return fail(`${l.when}: nobody answered the question, but its card is not open any more.`);
    if (!l.picked && l.open > 1) return fail(`${l.when}: the same question is open ${times(l.open)}.`);
  }
  return pass('The question was open once until it was answered.');
}

/** 5. No chat hangs. */
export function chatComesToRest(e: Evidence) {
  if (!e.rows) return skip('The chat is gone (rule 1), so it cannot hang.');
  if (e.rest.settled) return pass('The chat came to rest.');
  const why = e.rest.busy ? 'the agent still works' : e.rest.queue ? `${e.rest.queue} message(s) still wait in the queue` : `it still says "${e.rest.status}" with no agent at work`;
  return fail(`60 seconds after the restart ${why}.`);
}

/** 6. Saved files still open. A half line at the very end is fine: that write was cut off, and nobody was told it was
 *  saved. */
export function filesStillOpen(e: Evidence) {
  for (const { name, text } of e.files) {
    if (name.endsWith('.jsonl')) {
      const complete = text.split('\n').slice(0, -1);
      const bad = complete.findIndex((line) => line.trim() && !parses(line));
      if (bad >= 0) return fail(`Line ${bad + 1} of ${name} is not valid JSON.`);
    } else if (!parses(text)) return fail(`${name} is not valid JSON.`);
  }
  return e.files.length ? pass('Every saved file still opens.') : skip('No file had been saved yet.');
}
function parses(text: string) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** 7. No answer goes missing: what the agent remembers saying is also in the chat. */
export function answersAreInChat(e: Evidence) {
  if (!e.rows) return skip('The chat is gone (rule 1).');
  const said = e.memory.filter((m) => m.role === 'assistant' && m.content?.trim());
  if (!said.length) return skip('The agent said nothing yet.');
  const shown = e.rows.filter((r) => r.kind === 'assistant');
  const lost = said.find((m) => !shown.some((r) => has(r.text, m.content!.trim())));
  return lost ? fail(`The agent remembers saying "${lost.content!.trim()}", but the chat does not show it.`) : pass('Every answer is in the chat.');
}

/** 8. A tool step runs once. */
export function toolRunsOnce(e: Evidence) {
  const tools = e.accepted.filter((a) => a.kind === 'tool');
  if (!tools.length) return skip('This chat runs no command.');
  for (const { word } of tools) {
    const n = e.steps.filter((line) => line === word).length;
    if (n === 0) return fail(`The command for ${word} never ran.`);
    if (n > 1) return fail(`The command for ${word} ran ${times(n)}.`);
  }
  return pass('The command ran once.');
}

export const RULES: Rule[] = [
  { id: 1, title: 'An accepted message is in its chat exactly once', broken: 'bug', check: acceptedIsInChatOnce },
  { id: 2, title: 'The agent receives every accepted message', broken: 'bug', check: agentHearsAccepted },
  { id: 3, title: 'The agent receives it only once', broken: 'bug', check: agentHearsOnce },
  { id: 4, title: 'An open question stays open, once', broken: 'bug', check: questionStaysOnce },
  { id: 5, title: 'No chat hangs', broken: 'bug', check: chatComesToRest },
  { id: 6, title: 'Saved files still open', broken: 'bug', check: filesStillOpen },
  { id: 7, title: 'No answer goes missing', broken: 'question', check: answersAreInChat },
  { id: 8, title: 'A tool step runs once', broken: 'question', check: toolRunsOnce },
];

export const judge = (e: Evidence): Verdict[] => RULES.map((r) => ({ rule: r.id, ...r.check(e) }));

/** red: a bug rule failed. grey: only a question rule failed. green: nothing failed. */
export function colour(verdicts: Verdict[]): 'green' | 'red' | 'grey' {
  const failed = verdicts.filter((v) => v.verdict === 'fail').map((v) => RULES.find((r) => r.id === v.rule)!.broken);
  return failed.includes('bug') ? 'red' : failed.length ? 'grey' : 'green';
}
