// Each rule on a good and a broken example. `good` is a run where nothing went wrong; every test changes one thing in it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as rules from '../src/rules.ts';
import type { Evidence } from '../src/rules.ts';

const user = (word: string, by = 'person') => ({ kind: 'user', by, text: `Please handle ${word}.` });
const toAgent = (word: string) => ({ role: 'user', content: `Please handle ${word}.` });
const answer = (word: string) => ({ role: 'assistant', content: `Answer to ${word}` });

const good = (change: Partial<Evidence> = {}): Evidence => ({
  accepted: [{ word: 'kp-say-1', kind: 'say' }],
  rows: [user('kp-say-1'), { kind: 'assistant', text: 'Answer to kp-say-1' }],
  heard: [[toAgent('kp-say-1')]],
  memory: [toAgent('kp-say-1'), answer('kp-say-1')],
  rest: { settled: true, busy: false, status: 'input', queue: 0 },
  looks: [],
  files: [{ name: 'settled/tasks.json', text: '[]' }, { name: 'settled/events/a.jsonl', text: '{"a":1}\n{"b":2}\n' }],
  steps: [],
  ...change,
});
const says = (r: { verdict: string; reason: string }, verdict: string, words?: RegExp) => {
  assert.equal(r.verdict, verdict, r.reason);
  if (words) assert.match(r.reason, words);
};

test('a run where nothing went wrong is green', () => assert.equal(rules.colour(rules.judge(good())), 'green'));

test('rule 1: an accepted message is in its chat exactly once', () => {
  says(rules.acceptedIsInChatOnce(good()), 'pass');
  says(rules.acceptedIsInChatOnce(good({ rows: null })), 'fail', /chat is gone/);
  says(rules.acceptedIsInChatOnce(good({ rows: [] })), 'fail', /not in the chat/);
  says(rules.acceptedIsInChatOnce(good({ rows: [user('kp-say-1'), user('kp-say-1')] })), 'fail', /twice/);
  // Dreamshift's own note may repeat the text for the agent: that is not the person's message a second time.
  says(rules.acceptedIsInChatOnce(good({ rows: [user('kp-say-1'), user('kp-say-1', 'system')] })), 'pass');
  // No answer came, so keeping or losing it are both fine.
  says(rules.acceptedIsInChatOnce(good({ accepted: [], rows: null })), 'skip');
});

test('rule 2: the agent receives every accepted message', () => {
  says(rules.agentHearsAccepted(good()), 'pass');
  says(rules.agentHearsAccepted(good({ heard: [] })), 'fail', /never reached/);
  // The word in the agent's own answer does not count: the agent must have been sent the message.
  says(rules.agentHearsAccepted(good({ heard: [[answer('kp-say-1')]] })), 'fail');
});

test('rule 3: the agent receives it only once', () => {
  says(rules.agentHearsOnce(good()), 'pass');
  says(rules.agentHearsOnce(good({ memory: [toAgent('kp-say-1'), answer('kp-say-1'), toAgent('kp-say-1')] })), 'fail', /twice/);
  // Two requests that both carry the conversation so far are normal.
  says(rules.agentHearsOnce(good({ heard: [[toAgent('kp-say-1')], [toAgent('kp-say-1'), answer('kp-say-1')]] })), 'pass');
});

test('rule 4: an open question stays open, once', () => {
  const look = (open: number, picked: boolean) => [{ when: 'at the end', open, asked: 1, picked }];
  says(rules.questionStaysOnce(good({ looks: look(1, false) })), 'pass');
  says(rules.questionStaysOnce(good({ looks: look(0, true) })), 'pass');
  says(rules.questionStaysOnce(good({ looks: look(0, false) })), 'fail', /not open any more/);
  says(rules.questionStaysOnce(good({ looks: look(2, false) })), 'fail', /open twice/);
  says(rules.questionStaysOnce(good({ looks: look(1, true) })), 'fail', /open again/);
  says(rules.questionStaysOnce(good()), 'skip');
});

test('rule 5: no chat hangs', () => {
  const rest = (o: Partial<Evidence['rest']>) => good({ rest: { settled: false, busy: false, status: 'working', queue: 0, ...o } });
  says(rules.chatComesToRest(good()), 'pass');
  says(rules.chatComesToRest(rest({ busy: true })), 'fail', /still works/);
  says(rules.chatComesToRest(rest({ queue: 1 })), 'fail', /queue/);
  says(rules.chatComesToRest(rest({})), 'fail', /no agent at work/);
});

test('rule 6: saved files still open', () => {
  const file = (name: string, text: string) => good({ files: [{ name, text }] });
  says(rules.filesStillOpen(good()), 'pass');
  says(rules.filesStillOpen(file('killed/tasks.json', '[{"id":')), 'fail', /tasks\.json/);
  says(rules.filesStillOpen(file('killed/events/a.jsonl', '{"a":1}\n{"b":\n{"c":3}\n')), 'fail', /Line 2/);
  // Cut off in the middle of the last line: nobody was told that line was saved.
  says(rules.filesStillOpen(file('killed/events/a.jsonl', '{"a":1}\n{"b":')), 'pass');
});

test('rule 7: no answer goes missing', () => {
  says(rules.answersAreInChat(good()), 'pass');
  says(rules.answersAreInChat(good({ rows: [user('kp-say-1')] })), 'fail', /does not show/);
});

test('rule 8: a tool step runs once', () => {
  const tool = (steps: string[]) => good({ accepted: [{ word: 'kp-tool-1', kind: 'tool' }], steps });
  says(rules.toolRunsOnce(tool(['kp-tool-1'])), 'pass');
  says(rules.toolRunsOnce(tool([])), 'fail', /never ran/);
  says(rules.toolRunsOnce(tool(['kp-tool-1', 'kp-tool-1'])), 'fail', /twice/);
  says(rules.toolRunsOnce(good()), 'skip');
});

test('a broken bug rule is red, a broken question rule alone is grey', () => {
  assert.equal(rules.colour([{ rule: 7, verdict: 'fail', reason: '' }]), 'grey');
  assert.equal(rules.colour([{ rule: 7, verdict: 'fail', reason: '' }, { rule: 2, verdict: 'fail', reason: '' }]), 'red');
});
